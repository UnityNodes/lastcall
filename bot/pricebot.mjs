// Vita price bot — pushes real stock reference prices to the desk realm on Onyx,
// and writes real OHLC candles to web/public/candles.json for the Trade chart.
//
// Each cycle, per ticker: fetch Yahoo (one call gives the last price AND intraday
// OHLC candles), SetPrice(ticker, microUSD, observedAt) on-chain with the updater
// key, and store the candles. If a FINNHUB_KEY is set it is preferred for the live
// price (more reliable); Yahoo still supplies the candle history.
//
// Config: bot/.env (see .env.example). Run: node bot/pricebot.mjs
// No external deps — Node 18+ global fetch + child_process for gnokey.

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

function loadEnv() {
  const env = { ...process.env };
  const f = join(HERE, '.env');
  if (existsSync(f)) {
    for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return env;
}
const ENV = loadEnv();

const CFG = {
  gnokey: ENV.GNOKEY || 'D:\\dev\\go\\bin\\gnokey.exe',
  home: join(ROOT, '.gnokey'),
  passFile: join(ROOT, '.gnokey.pass'),
  key: ENV.GNOKEY_KEY || 'deskdev',
  remote: ENV.REMOTE || 'https://rpc.onyx.testnets.gno.land:443',
  chainId: ENV.CHAINID || 'onyx-1',
  pkgpath: ENV.PKGPATH || 'gno.land/r/g1dhf7qvq8v8nx7vcr2huvgs2ppeujvc8caqcd2n/vitadesk7',
  finnhubKey: ENV.FINNHUB_KEY || '',
  pollSec: Number(ENV.POLL_SEC || 45),
  tickers: (ENV.TICKERS || 'NVDA,AAPL,TSLA,MSFT,AMZN').split(',').map((s) => s.trim()).filter(Boolean),
  interval: ENV.INTERVAL || '5m',
  range: ENV.RANGE || '5d',
  forceOpen: ENV.FORCE_MARKET_OPEN !== '0', // desk runs 24/7 by default; set FORCE_MARKET_OPEN=0 to honor real US market hours
  candlesOut: join(ROOT, 'web', 'public', 'candles.json'),
};

const MICRO = 1_000_000;
const pass = readFileSync(CFG.passFile, 'utf8').trim();
const log = (...a) => console.log(new Date().toISOString(), ...a);

// --- price sources ---
async function fromFinnhub(ticker) {
  const r = await fetch(`https://finnhub.io/api/v1/quote?symbol=${ticker}&token=${CFG.finnhubKey}`);
  if (!r.ok) throw new Error(`finnhub ${r.status}`);
  const j = await r.json();
  if (!(j?.c > 0)) throw new Error('finnhub no price');
  return j.c;
}
// Yahoo gives the last price and the OHLC candle array in one call.
// query1 is the reliable host (query2 now 404s); no key needed, but it
// rate-limits under burst, so cycle() spaces the tickers out.
const YAHOO_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
async function fromYahoo(ticker, interval, range) {
  let j = null, lastErr = 'yahoo unreachable';
  for (const host of YAHOO_HOSTS) {
    try {
      const url = `https://${host}/v8/finance/chart/${ticker}?interval=${interval}&range=${range}`;
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!r.ok) { lastErr = `yahoo ${r.status}`; continue; }
      j = await r.json();
      break;
    } catch (e) { lastErr = e.message; }
  }
  if (!j) throw new Error(lastErr);
  const res = j?.chart?.result?.[0];
  const price = res?.meta?.regularMarketPrice;
  const ts = res?.timestamp || [];
  const q = res?.indicators?.quote?.[0] || {};
  const candles = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if (o == null || h == null || l == null || c == null) continue;
    candles.push([ts[i], +o.toFixed(4), +h.toFixed(4), +l.toFixed(4), +c.toFixed(4)]);
  }
  return { price: price > 0 ? price : null, candles, state: res?.meta?.marketState || null };
}

// --- on-chain writes via gnokey ---
function maketx(funcName, callArgs) {
  return new Promise((resolve, reject) => {
    const args = ['maketx', 'call', '-insecure-password-stdin', '-pkgpath', CFG.pkgpath, '-func', funcName];
    for (const a of callArgs) args.push('-args', String(a));
    args.push('-gas-fee', '1000000ugnot', '-gas-wanted', '20000000', '-broadcast',
      '-chainid', CFG.chainId, '-remote', CFG.remote, '-home', CFG.home, CFG.key);
    // gnokey's -insecure-password-stdin reads the password from a redirected stdin;
    // feed it via a temp file (piping stdin.write gives "invalid account password").
    const feed = join(tmpdir(), `vitafeed_${randomUUID()}.txt`);
    writeFileSync(feed, pass + '\r\n');
    const fd = openSync(feed, 'r');
    const done = () => { try { closeSync(fd); } catch {} try { unlinkSync(feed); } catch {} };
    const p = spawn(CFG.gnokey, args, { windowsHide: true, stdio: [fd, 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => {
      done();
      const all = out + err;
      if (code === 0 && !/--= Error =--/.test(all)) resolve(all);
      else reject(new Error(((all.match(/Data:\s*(.+)/) || [])[1] || `exit ${code}`).trim().slice(0, 200)));
    });
    p.on('error', (e) => { done(); reject(e); });
  });
}
const setPrice = (ticker, microValue, observedAt) => maketx('SetPrice', [ticker, microValue, observedAt]);
const setMarketOpen = (open) => maketx('SetMarketOpen', [open ? 'true' : 'false']);

// read-only eval against the realm (same abci_query the frontend uses)
async function qeval(expr) {
  const data = Buffer.from(`${CFG.pkgpath}.${expr}`).toString('base64');
  const body = { jsonrpc: '2.0', id: '1', method: 'abci_query', params: { path: 'vm/qeval', data, height: '0', prove: false } };
  const r = await fetch(CFG.remote, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  const rb = j?.result?.response?.ResponseBase;
  if (rb?.Error) throw new Error(rb.Log || 'query error');
  return rb?.Data ? Buffer.from(rb.Data, 'base64').toString('utf8') : '';
}

// keeper: open any limit order whose trigger price has been reached
async function keeperStep() {
  let raw;
  try { raw = await qeval('AllLimits()'); } catch (e) { log(`keeper read failed: ${e.message}`); return; }
  const m = (raw || '').match(/"([\s\S]*)"/);
  const str = m ? m[1] : '';
  if (!str) return;
  const ready = [];
  for (const line of str.split(';')) {
    const [id, , side, limit, mark] = line.split(',');
    const long = side === 'L', lim = Number(limit), mk = Number(mark);
    if ((long && mk <= lim) || (!long && mk >= lim)) ready.push(Number(id));
  }
  for (const id of ready) {
    try { await maketx('TriggerLimit', [String(id)]); log(`triggered limit #${id}`); }
    catch (e) { log(`trigger #${id} failed: ${e.message}`); }
    await sleep(1500);
  }
}

// keeper: close any open position whose stop-loss or take-profit has been reached.
// Runs every cycle (stops protect positions 24/7, like liquidations).
async function keeperStopsStep() {
  let raw;
  try { raw = await qeval('AllStops()'); } catch (e) { log(`stops read failed: ${e.message}`); return; }
  const m = (raw || '').match(/"([\s\S]*)"/);
  const str = m ? m[1] : '';
  if (!str) return;
  const ready = [];
  for (const line of str.split(';')) {
    const [id, , side, sl, tp, mark] = line.split(',');
    const long = side === 'L', SL = Number(sl), TP = Number(tp), mk = Number(mark);
    const hit = long
      ? (SL > 0 && mk <= SL) || (TP > 0 && mk >= TP)
      : (SL > 0 && mk >= SL) || (TP > 0 && mk <= TP);
    if (hit) ready.push(Number(id));
  }
  for (const id of ready) {
    try { await maketx('TriggerStop', [String(id)]); log(`triggered stop #${id}`); }
    catch (e) { log(`stop #${id} failed: ${e.message}`); }
    await sleep(1500);
  }
}

// Timeframe presets the Trade chart offers. `src` points at a stored series
// (i = intraday 5m, d = daily 1d); `bars` = how many trailing bars to show
// (0 = all). The bot fetches the two raw series; the UI slices these.
const TF = [
  { k: '1D', src: 'i', bars: 78 },  // ~1 US session of 5m bars
  { k: '1W', src: 'i', bars: 0 },   // the full 5-day intraday series
  { k: '1M', src: 'd', bars: 22 },
  { k: '3M', src: 'd', bars: 66 },
  { k: '1Y', src: 'd', bars: 0 },   // the full 1-year daily series
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- candles.json ---
function loadStore() {
  try { const j = JSON.parse(readFileSync(CFG.candlesOut, 'utf8')); return { candles: j.candles || {}, live: j.live || {} }; }
  catch { return { candles: {}, live: {} }; }
}
function writeStore(store, ts) {
  mkdirSync(dirname(CFG.candlesOut), { recursive: true });
  writeFileSync(CFG.candlesOut, JSON.stringify({ updated: ts, tf: TF, live: store.live, candles: store.candles }));
}

// --- loop ---
const store = loadStore();

async function cycle() {
  const ts = Math.floor(Date.now() / 1000);
  let mState = null; // US market state from Yahoo (REGULAR / CLOSED / PRE / POST)
  for (const tk of CFG.tickers) {
    let price = null, intra = null, daily = null;
    // intraday 5m (last price + 1D/1W chart + market state)
    try { const y = await fromYahoo(tk, '5m', '5d'); if (y.price != null) price = y.price; if (y.candles.length) intra = y.candles; if (y.state) mState = y.state; }
    catch (e) { log(`yahoo 5m ${tk} failed: ${e.message}`); }
    await sleep(3500); // space calls; Yahoo keyless 404s under burst
    // daily 1d (1M/3M/1Y chart)
    try { const y = await fromYahoo(tk, '1d', '1y'); if (price == null && y.price != null) price = y.price; if (y.candles.length) daily = y.candles; }
    catch (e) { log(`yahoo 1d ${tk} failed: ${e.message}`); }
    if (CFG.finnhubKey) { try { price = await fromFinnhub(tk); } catch (e) { log(`finnhub ${tk} failed: ${e.message}`); } }
    if (price == null) price = store.live[tk] ?? null; // keep last good

    const prev = store.candles[tk] || {};
    store.candles[tk] = { i: intra || prev.i || [], d: daily || prev.d || [] };

    if (price == null) { log(`${tk} skipped (no price)`); }
    else {
      try {
        await setPrice(tk, Math.round(price * MICRO), ts);
        store.live[tk] = price;
        const ni = store.candles[tk].i.length, nd = store.candles[tk].d.length;
        log(`SetPrice ${tk} = $${price.toFixed(2)} · ${ni} intraday / ${nd} daily`);
      } catch (e) { log(`${tk} SetPrice failed: ${e.message}`); }
    }
    await sleep(3500);
  }
  // push market open/closed: forced 24/7 for demos, or the real state (REGULAR = open)
  const open = CFG.forceOpen ? true : (mState ? mState === 'REGULAR' : null);
  if (open != null) {
    try { await setMarketOpen(open); log(`market ${open ? 'OPEN' : 'closed'}${CFG.forceOpen ? ' (forced)' : ` (${mState})`}`); }
    catch (e) { log(`SetMarketOpen failed: ${e.message}`); }
  }
  if (open) { await keeperStep(); } // execute ready limit orders while the market is open
  await keeperStopsStep();           // close positions whose SL/TP was hit (24/7)
  writeStore(store, ts);
}

log(`price bot starting · price=${CFG.finnhubKey ? 'finnhub(+yahoo)' : 'yahoo (no key)'} · candles=yahoo 5m/5d + 1d/1y · every ${CFG.pollSec}s · ${CFG.tickers.join(',')}`);
if (!CFG.finnhubKey) log('note: no FINNHUB_KEY — Yahoo only; it rate-limits under sustained polling. Add a free key in bot/.env.');
await cycle();
if (ENV.ONCE === '1') { log('done (ONCE)'); process.exit(0); }
setInterval(() => cycle().catch((e) => log('cycle error', e.message)), CFG.pollSec * 1000);
