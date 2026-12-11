// LastCall keeper: pushes this updater's quotes to the desk realm on Onyx in one
// batched transaction per cycle and votes on market hours. With ROLE=keeper (the
// default) it also writes OHLC candles for the charts and, once the desk price
// has moved past this cycle, fills orders, closes, stops, liquidations and the
// closed-market cuts. ROLE=quoter only quotes, as another updater.
//
// Cycles are scheduled from the desk price stamp (GetPrice ObservedAt): every
// POLL_SEC while the market is open, POLL_CLOSED_SEC while it is closed. All
// updaters quote at the same slot and stamp their quotes with it, so the realm
// forms a price from the first quorum and a later quote for that slot adds
// nothing. Every
// DEMAND_SEC in between, each updater asks the Onyx indexer whether a new order
// or close request is waiting; if so all of them quote at that same mark, so a
// trade fills in about a minute even while the market is closed, and gas is
// spent only when someone trades.
//
// Config: bot/.env (see .env.example). Run: node bot/pricebot.mjs

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadEnv, remotesOf, parseRows, oldestFirst, largestFirst, quoteBatch, qevalString, qevalInt, pageOffsets, parseUgnot, shouldTopUp, planAttempts, batchesOf, batchGas, noteResult, dropGone, checkedPrice, parseDollars, closeOnDay, nasdaqCloseDay, regularSession, soloPriceOk, spendEarly, wakeForSession, openVoteOwed, nextSlot, nextQuoteAt, observationMark, observedAtOf, requestQuery, latestHeightOf } from './lib.mjs';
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
  remotes: remotesOf(ENV),
  chainId: ENV.CHAINID || 'onyx-1',
  pkgpath: ENV.PKGPATH || 'gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v10',
  role: ENV.ROLE || 'keeper',
  primary: ENV.PRICE_PRIMARY || 'yahoo',
  tolerance: Number(ENV.PRICE_TOLERANCE || 0.02),
  closedTolerance: Number(ENV.PRICE_TOLERANCE_CLOSED || 0.05),
  soloMaxMove: Number(ENV.SOLO_MAX_MOVE || 0.1),
  pollSec: Number(ENV.POLL_SEC || 60),
  pollClosedSec: Number(ENV.POLL_CLOSED_SEC || 480),
  demandSec: Number(ENV.DEMAND_SEC || 30),
  earlyPerHour: Number(ENV.EARLY_PER_HOUR || 20),
  requestLagSec: Number(ENV.REQUEST_LAG_SEC || 12),
  quoteWithinSec: Number(ENV.QUOTE_WITHIN_SEC || 480),
  indexer: ENV.INDEXER_URL || 'https://indexer.onyx.testnets.gno.land/graphql/query',
  address: ENV.KEEPER_ADDR || '',
  faucetUrl: ENV.FAUCET_URL || '',
  balanceFloor: Number(ENV.BALANCE_FLOOR_UGNOT || 25_000_000),
  tickers: (ENV.TICKERS || 'NVDA,AAPL,TSLA,MSFT,AMZN').split(',').map((s) => s.trim()).filter(Boolean),
  gasWanted: Number(ENV.GAS_WANTED || 40_000_000),
  batchMax: Number(ENV.BATCH_MAX || 25),
  batchGasBase: Number(ENV.BATCH_GAS_BASE || 20_000_000),
  batchGasPerItem: Number(ENV.BATCH_GAS_PER_ITEM || 25_000_000),
  priceGasWanted: Number(ENV.PRICE_GAS_WANTED || 16_000_000),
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
  return { price: parseDollars(d?.primaryData?.lastSalePrice), status: d?.marketStatus || null, day: nasdaqCloseDay(d) };
}

const CLOSE_LOOKBACK_DAYS = 10;

async function nasdaqClose(ticker, day) {
  const from = new Date(Date.now() - CLOSE_LOOKBACK_DAYS * 86400_000).toISOString().slice(0, 10);
  const r = await fetch(`https://api.nasdaq.com/api/quote/${ticker}/historical?assetclass=stocks&fromdate=${from}&limit=1`, {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    signal: timeout(),
  });
  if (!r.ok) throw new Error(`nasdaq close ${r.status}`);
  const rows = (await r.json())?.data?.tradesTable?.rows;
  const close = closeOnDay(day, rows);
  if (close == null) log(`nasdaq close ${ticker}: last trade "${day}" has no matching row (latest ${rows?.[0]?.date}), using the other source`);
  return close;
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
  return { price: price > 0 ? price : null, candles, period: res?.meta?.currentTradingPeriod?.regular || null };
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

async function fillInBatches(label, ids, func, deadline) {
  const left = [];
  for (const chunk of batchesOf(ids, CFG.batchMax)) {
    if (Date.now() >= deadline) { left.push(...chunk); continue; }
    try {
      await maketx(func, [chunk.join(';')], batchGas(chunk.length, CFG.batchGasBase, CFG.batchGasPerItem));
      log(`${label} batch ${chunk.join(',')} executed`);
    } catch (e) {
      log(`${label} batch ${chunk.join(',')} failed: ${e.message}`);
      left.push(...chunk);
    }
  }
  return left;
}

async function execute(label, count, list, pick, func, batchFunc) {
  let ids;
  try { ids = pick(await readAll(count, list)); }
  catch (e) { log(`${label} read failed: ${e.message.slice(0, 160)}`); return; }
  failures = dropGone(failures, label, ids);
  const deadline = Date.now() + EXEC_BUDGET_MS;
  if (batchFunc && ids.length) {
    const nowSec = Math.floor(Date.now() / 1000);
    const resting = ids.filter((id) => failures[`${label}:${id}`]?.nextAt > nowSec);
    const left = await fillInBatches(label, ids.filter((id) => !resting.includes(id)), batchFunc, deadline);
    ids = [...left, ...resting];
  }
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
  let price = null, intra = null, daily = null, period = null;
  try { const y = await fromYahoo(ticker, '5m', '5d'); price = y.price; period = y.period; if (y.candles.length) intra = y.candles; }
  catch (e) { log(`yahoo 5m ${ticker} failed: ${e.message}`); }
  if (wantDaily || !prev?.d?.length) {
    await sleep(1200);
    try { const y = await fromYahoo(ticker, '1d', '1y'); price ??= y.price; if (y.candles.length) daily = y.candles; }
    catch (e) { log(`yahoo 1d ${ticker} failed: ${e.message}`); }
  }
  let second = { price: null, status: null };
  try { second = await fromNasdaq(ticker); }
  catch (e) { log(`nasdaq ${ticker} failed: ${e.message}`); }
  const open = regularSession(period, second.status, Math.floor(Date.now() / 1000));
  if (open === false && second.price != null) {
    try { second = { ...second, price: await nasdaqClose(ticker, second.day) }; }
    catch (e) { log(`nasdaq close ${ticker} failed: ${e.message}`); second = { ...second, price: null }; }
  }
  const [first, check] = CFG.primary === 'nasdaq' ? [second.price, price] : [price, second.price];
  let checked = checkedPrice(first, check, open === false ? CFG.closedTolerance : CFG.tolerance);
  if (checked == null && price > 0 && second.price > 0) log(`${ticker}: yahoo $${price} and nasdaq $${second.price} disagree, skipping`);
  if (checked != null && !(price > 0 && second.price > 0)) {
    const desk = await deskValueOf(ticker);
    if (!soloPriceOk(checked, desk, CFG.soloMaxMove)) { log(`${ticker}: only one source answered and $${checked} is far from the desk's $${desk}, skipping`); checked = null; }
  }
  return { price: checked, open, period, candles: { i: intra || prev?.i || [], d: daily || prev?.d || [] } };
}

let store = loadStore();
let lastDaily = 0;
let lastVote = null;
let marketOpen = true;
let session = null;
let wokeFor = 0;

async function recordedVote() {
  if (!CFG.address) return lastVote;
  try {
    const v = qevalString(await qeval(`MarketVoteOf("${CFG.address}")`));
    return v === 'open' ? true : v === 'closed' ? false : null;
  } catch { return lastVote; }
}

async function vote(open) {
  if (open == null || open === (await recordedVote())) return;
  try {
    await maketx('SetMarketOpen', [open ? 'true' : 'false'], CFG.priceGasWanted);
    lastVote = open;
    log(`voted market ${open ? 'open' : 'closed'}`);
  } catch (e) { log(`market vote failed: ${e.message}`); }
}

async function readOpen() {
  try { return /\btrue\b/.test(await qeval('IsMarketOpen()')); } catch { return marketOpen; }
}

async function deskValueOf(ticker) {
  try { return Number((await qeval(`GetPrice("${ticker}")`)).match(/\((\d+) int64\)/)?.[1] ?? 0) / MICRO; }
  catch { return 0; }
}

async function deskPriceAt(ticker) {
  return observedAtOf(await qeval(`GetPrice("${ticker}")`));
}

async function waitForDeskPrice(ticker, since) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try { if ((await deskPriceAt(ticker)) >= since) return true; } catch {}
    await sleep(3000);
  }
  return false;
}

async function act() {
  await execute('order', 'OrderCount()', 'ReadyOrders', oldestFirst, 'FillOrder', 'FillOrders');
  await execute('close', 'OpenPerpCount()', 'ReadyCloses', oldestFirst, 'FillClose', 'FillCloses');
  await execute('liquidation', 'OpenPerpCount()', 'AllLiquidatable', largestFirst, 'Liquidate', 'LiquidateMany');
  await execute('stop', 'OpenPerpCount()', 'ReadyStops', largestFirst, 'TriggerStop', 'TriggerStops');
  await execute('delever', 'OpenPerpCount()', 'Overleveraged', largestFirst, 'Delever', 'DeleverMany');
}

async function cycle(started) {
  const keeper = CFG.role === 'keeper';
  const wantDaily = keeper && started - lastDaily >= CFG.dailyEverySec;
  const prices = {};
  let open = null;
  for (const ticker of CFG.tickers) {
    const got = await fetchTicker(ticker, store.candles[ticker], wantDaily);
    store = { candles: { ...store.candles, [ticker]: got.candles }, live: got.price == null ? store.live : { ...store.live, [ticker]: got.price } };
    if (got.price != null) prices[ticker] = Math.round(got.price * MICRO);
    open ??= got.open;
    if (got.period?.start > 0) session = got.period;
    await sleep(1200);
  }
  if (wantDaily) lastDaily = started;

  await vote(open);
  const batch = quoteBatch(prices);
  let pushed = false;
  if (!batch) log('no fresh quote from any source, pushing nothing');
  else if (await pushPrices(batch, started)) {
    pushed = true;
    log(`quoted ${Object.entries(prices).map(([t, v]) => `${t} $${(v / MICRO).toFixed(2)}`).join(' · ')}`);
  }
  marketOpen = await readOpen();
  await watchBalance();
  if (!keeper) return;

  try { writeStore(store, started); } catch (e) { log(`candles write failed: ${e.message}`); }
  const first = Object.keys(prices)[0];
  if (pushed && first && !(await waitForDeskPrice(first, started))) log('desk price did not move this cycle, other updaters are late');
  await act();
}

async function latestRequest() {
  const r = await fetch(CFG.indexer, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: requestQuery(), variables: { desk: CFG.pkgpath } }),
    signal: timeout(),
  });
  if (!r.ok) throw new Error(`indexer ${r.status}`);
  return latestHeightOf(await r.json());
}

let servedRequest = await latestRequest().catch(() => 0);

async function requested() {
  try {
    const h = await latestRequest();
    if (h <= servedRequest) return false;
    servedRequest = h;
    return true;
  } catch { return false; }
}

let earlyAt = [];

async function deskStamp() {
  try { return await deskPriceAt(CFG.tickers[0]); } catch { return 0; }
}

let staleSec = 0;

async function waitForCycle(every) {
  staleSec ||= await qeval('MaxPriceAge()').then(qevalInt).catch(() => 0);
  const bound = { gridSec: CFG.demandSec, withinSec: CFG.quoteWithinSec, staleSec: staleSec || every };
  let stamp = await deskStamp();
  for (;;) {
    const due = nextQuoteAt(Date.now(), stamp, every, bound);
    const step = every > CFG.demandSec ? Math.min(nextSlot(Date.now(), CFG.demandSec), due) : due;
    await sleep(step - Date.now());
    stamp = (await deskStamp()) || stamp;
    if (nextQuoteAt(step - 1, stamp, every, bound) <= step) return { why: null, at: step };
    if (every > CFG.pollSec && wakeForSession(session, Math.floor(step / 1000), wokeFor)) { wokeFor = session.start; return { why: 'the regular session started', at: step }; }
    if (every > CFG.pollSec && openVoteOwed(session, Math.floor(Date.now() / 1000), lastVote)) await vote(true);
    if (every > CFG.pollSec && (await readOpen())) { marketOpen = true; return { why: 'the market opened', at: step }; }
    if (!(await requested())) continue;
    const early = spendEarly(earlyAt, Math.floor(Date.now() / 1000), CFG.earlyPerHour);
    earlyAt = early.times;
    if (!early.ok) { log('a new request waits for the regular cycle: early quotes are at their hourly cap'); continue; }
    await sleep(CFG.requestLagSec * 1000);
    return { why: 'a new request', at: step + CFG.requestLagSec * 1000 };
  }
}

log(`${CFG.role} starting · ${CFG.primary} checked against ${CFG.primary === 'nasdaq' ? 'yahoo' : 'nasdaq'} · every ${CFG.pollSec}s open, ${CFG.pollClosedSec}s closed, ${CFG.demandSec}s on a new request · ${CFG.tickers.join(',')} · ${CFG.pkgpath} · rpc ${CFG.remotes.join(', then ')}`);
for (;;) {
  const every = marketOpen ? CFG.pollSec : CFG.pollClosedSec;
  const { why, at } = ENV.ONCE === '1' ? { why: null, at: null } : await waitForCycle(every);
  if (why) log(`quoting early for ${why}`);
  const started = observationMark(at, Date.now());
  await cycle(started).catch((e) => log('cycle error', e.message));
  if (ENV.ONCE === '1') break;
}
