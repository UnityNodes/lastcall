// LastCall keeper: pushes reference prices to the desk realm on Onyx in one
// batched transaction per cycle, writes OHLC candles for the Trade chart, and
// executes ready limit orders, stops and liquidations.
//
// A quote is only pushed when it was fetched this cycle and the two sources do
// not disagree. Otherwise the realm's quote ages out and the desk stops trading
// on its own.
//
// Config: bot/.env (see .env.example). Run: node bot/pricebot.mjs

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadEnv, parseRows, readyLimits, readyStops, quoteBatch, qevalString, qevalInt, pageOffsets, parseUgnot, shouldTopUp, planAttempts, noteResult, dropGone, checkedPrice, parseDollars, regularSession } from './lib.mjs';
import { createGno } from './gno.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

const envFile = join(HERE, '.env');
const ENV = { ...(existsSync(envFile) ? loadEnv(readFileSync(envFile, 'utf8')) : {}), ...process.env };

const CFG = {
  gnokey: ENV.GNOKEY || 'gnokey',
  home: ENV.GNOKEY_HOME || join(ROOT, '.gnokey'),
  passFile: ENV.GNOKEY_PASS_FILE || join(ROOT, '.gnokey.pass'),
  key: ENV.GNOKEY_KEY || 'keeper',
  remote: ENV.REMOTE || 'https://rpc.onyx.testnets.gno.land:443',
  chainId: ENV.CHAINID || 'onyx-1',
  pkgpath: ENV.PKGPATH || 'gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v3',
  tolerance: Number(ENV.PRICE_TOLERANCE || 0.02),
  pollSec: Number(ENV.POLL_SEC || 180),
  address: ENV.KEEPER_ADDR || '',
  faucetUrl: ENV.FAUCET_URL || '',
  balanceFloor: Number(ENV.BALANCE_FLOOR_UGNOT || 25_000_000),
  tickers: (ENV.TICKERS || 'NVDA,AAPL,TSLA,MSFT,AMZN').split(',').map((s) => s.trim()).filter(Boolean),
  gasWanted: Number(ENV.GAS_WANTED || 40_000_000),
  priceGasWanted: Number(ENV.PRICE_GAS_WANTED || 12_000_000),
  dailyEverySec: Number(ENV.DAILY_EVERY_SEC || 3600),
  candlesOut: ENV.CANDLES_OUT || join(ROOT, 'web', 'public', 'candles.json'),
};

const MICRO = 1_000_000;
const pass = readFileSync(CFG.passFile, 'utf8').trim();
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timeout = () => AbortSignal.timeout(15_000);
const gno = createGno({ ...CFG, pass });
const { abci, qeval } = gno;
const maketx = (funcName, args, gasWanted = CFG.gasWanted) => gno.maketx(funcName, args, gasWanted);

async function fromNasdaq(ticker) {
  const r = await fetch(`https://api.nasdaq.com/api/quote/${ticker}/info?assetclass=stocks`, {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    signal: timeout(),
  });
  if (!r.ok) throw new Error(`nasdaq ${r.status}`);
  const d = (await r.json())?.data;
  return { price: parseDollars(d?.primaryData?.lastSalePrice), status: d?.marketStatus || null };
}

const YAHOO_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
async function fromYahoo(ticker, interval, range) {
  let j = null, lastErr = 'yahoo unreachable';
  for (const host of YAHOO_HOSTS) {
    try {
      const url = `https://${host}/v8/finance/chart/${ticker}?interval=${interval}&range=${range}`;
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: timeout() });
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

let lastTopUp = 0;

async function watchBalance() {
  if (!CFG.address) return;
  try {
    const balance = parseUgnot(await abci(`bank/balances/${CFG.address}`, ''));
    const now = Math.floor(Date.now() / 1000);
    if (!shouldTopUp({ balance, floor: CFG.balanceFloor, now, lastTry: lastTopUp, everySec: 3600 })) return;
    log(`gas low: ${(balance / MICRO).toFixed(2)} GNOT`);
    if (!CFG.faucetUrl) return;
    lastTopUp = now;
    log(await gno.requestFaucet(CFG.faucetUrl, CFG.address));
  } catch (e) { log(`balance check failed: ${e.message.slice(0, 160)}`); }
}

const PAGE = 200;

async function readAll(count, list) {
  const rows = [];
  for (const offset of pageOffsets(qevalInt(await qeval(count)), PAGE)) {
    rows.push(...parseRows(qevalString(await qeval(`${list}(${offset},${PAGE})`))));
  }
  return rows;
}

const EXEC_BUDGET_MS = 30_000;
const EXEC_MAX = 8;
let failures = {};

async function execute(label, count, list, pick, func) {
  let ids;
  try { ids = pick(await readAll(count, list)); }
  catch (e) { log(`${label} read failed: ${e.message.slice(0, 160)}`); return; }
  failures = dropGone(failures, label, ids);
  const deadline = Date.now() + EXEC_BUDGET_MS;
  for (const id of planAttempts(ids, failures, label, Math.floor(Date.now() / 1000), EXEC_MAX)) {
    if (Date.now() >= deadline) break;
    let ok = false;
    try { await maketx(func, [id]); ok = true; log(`${label} #${id} executed`); }
    catch (e) { log(`${label} #${id} failed: ${e.message}`); }
    failures = noteResult(failures, `${label}:${id}`, ok, Math.floor(Date.now() / 1000));
    await sleep(1500);
  }
}

const PUSH_TRIES = 3;
const PUSH_RETRY_MS = 30_000;

async function pushPrices(batch, observedAt) {
  for (let attempt = 1; attempt <= PUSH_TRIES; attempt++) {
    try { await maketx('SetPrices', [batch, observedAt], CFG.priceGasWanted); return true; }
    catch (e) { log(`SetPrices failed (try ${attempt}/${PUSH_TRIES}): ${e.message}`); }
    if (attempt < PUSH_TRIES && ENV.ONCE !== '1') await sleep(PUSH_RETRY_MS);
  }
  return false;
}

const TF = [
  { k: '1D', src: 'i', bars: 78 },
  { k: '1W', src: 'i', bars: 0 },
  { k: '1M', src: 'd', bars: 22 },
  { k: '3M', src: 'd', bars: 66 },
  { k: '1Y', src: 'd', bars: 0 },
];

function loadStore() {
  try { const j = JSON.parse(readFileSync(CFG.candlesOut, 'utf8')); return { candles: j.candles || {}, live: j.live || {} }; }
  catch { return { candles: {}, live: {} }; }
}
function writeStore(store, ts) {
  mkdirSync(dirname(CFG.candlesOut), { recursive: true });
  const tmp = `${CFG.candlesOut}.tmp`;
  writeFileSync(tmp, JSON.stringify({ updated: ts, tf: TF, live: store.live, candles: store.candles }));
  renameSync(tmp, CFG.candlesOut);
}

async function fetchTicker(ticker, prev, wantDaily) {
  let price = null, intra = null, daily = null, state = null;
  try { const y = await fromYahoo(ticker, '5m', '5d'); price = y.price; state = y.state; if (y.candles.length) intra = y.candles; }
  catch (e) { log(`yahoo 5m ${ticker} failed: ${e.message}`); }
  if (wantDaily || !prev?.d?.length) {
    await sleep(1200);
    try { const y = await fromYahoo(ticker, '1d', '1y'); price ??= y.price; if (y.candles.length) daily = y.candles; }
    catch (e) { log(`yahoo 1d ${ticker} failed: ${e.message}`); }
  }
  let second = { price: null, status: null };
  try { second = await fromNasdaq(ticker); }
  catch (e) { log(`nasdaq ${ticker} failed: ${e.message}`); }
  const checked = checkedPrice(price, second.price, CFG.tolerance);
  if (checked == null && price > 0 && second.price > 0) log(`${ticker}: yahoo $${price} and nasdaq $${second.price} disagree, skipping`);
  return { price: checked, open: regularSession(state, second.status), candles: { i: intra || prev?.i || [], d: daily || prev?.d || [] } };
}

let store = loadStore();
let lastDaily = 0;

async function cycle() {
  const started = Math.floor(Date.now() / 1000);
  const wantDaily = started - lastDaily >= CFG.dailyEverySec;
  const prices = {};
  let open = null;
  for (const ticker of CFG.tickers) {
    const got = await fetchTicker(ticker, store.candles[ticker], wantDaily);
    store = { candles: { ...store.candles, [ticker]: got.candles }, live: got.price == null ? store.live : { ...store.live, [ticker]: got.price } };
    if (got.price != null) prices[ticker] = Math.round(got.price * MICRO);
    open ??= got.open;
    await sleep(1200);
  }
  if (wantDaily) lastDaily = started;

  const batch = quoteBatch(prices);
  if (!batch) log('no fresh quote from any source, pushing nothing');
  else if (await pushPrices(batch, Math.floor(Date.now() / 1000))) {
    log(`prices ${Object.entries(prices).map(([t, v]) => `${t} $${(v / MICRO).toFixed(2)}`).join(' · ')}`);
  }

  if (open != null) {
    try {
      if (/\btrue\b/.test(await qeval('IsMarketOpen()')) !== open) {
        await maketx('SetMarketOpen', [open ? 'true' : 'false'], CFG.priceGasWanted);
        log(`market ${open ? 'open' : 'closed'}`);
      }
    } catch (e) { log(`market flag failed: ${e.message}`); }
  }

  await execute('liquidation', 'OpenPerpCount()', 'AllLiquidatable', (rows) => rows.map((r) => r[0]), 'Liquidate');
  await execute('stop', 'OpenPerpCount()', 'AllStops', readyStops, 'TriggerStop');
  await execute('limit', 'LimitCount()', 'AllLimits', readyLimits, 'TriggerLimit');
  writeStore(store, started);
  await watchBalance();
}

log(`keeper starting · yahoo checked against nasdaq · every ${CFG.pollSec}s · ${CFG.tickers.join(',')} · ${CFG.pkgpath}`);
for (;;) {
  const t0 = Date.now();
  await cycle().catch((e) => log('cycle error', e.message));
  if (ENV.ONCE === '1') break;
  await sleep(Math.max(5_000, CFG.pollSec * 1000 - (Date.now() - t0)));
}
