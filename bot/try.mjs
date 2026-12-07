// LastCall "try without a wallet": a localhost service that places one small,
// fixed-size perp order on Onyx from a demo wallet, so a visitor sees a real
// trade without installing anything. The visitor picks only the market and the
// side. The order fills on the next desk price; the service follows it with
// OrderStatus and hands the visitor's close key over to the position.

import http from 'node:http';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { createGno } from './gno.mjs';
import { qevalString, qevalInt, parseRows, parseUgnot, shouldTopUp } from './lib.mjs';
import { parseOpen, parseClose, clientBucket, holdsKey, otherSideTaken, closedRoom, takeSlot, demoSize, parseTx, adopt, expired, newKey, sameKey, claimer, settle } from './trylib.mjs';

const E = process.env;
const need = (name) => { if (!E[name]) throw new Error(`${name} is not set`); return E[name]; };
const CFG = {
  address: need('DEMO_ADDR'),
  port: Number(E.TRY_PORT || 3481),
  state: E.TRY_STATE || '/var/lib/lastcall-try/state.json',
  faucetUrl: E.FAUCET_URL || '',
  margin: 100_000_000,
  leverage: 2,
  ttlSec: 600,
  maxOpen: 8,
  rules: { perClient: Number(E.TRY_PER_CLIENT || 3), windowSec: 3600, perDay: Number(E.TRY_PER_DAY || 40) },
  dayRules: { perClient: Number(E.TRY_PER_CLIENT_DAY || 6), windowSec: 86400, perDay: Number(E.TRY_PER_DAY || 40) },
  attemptRules: { perClient: 6, windowSec: 600, perDay: 500 },
  closesPerSweep: 3,
  gas: 40_000_000,
  gnotStop: 3_000_000,
  gnotFloor: 15_000_000,
  usdFloor: 1_000_000_000,
};

const gno = createGno({
  gnokey: E.GNOKEY || 'gnokey',
  home: need('GNOKEY_HOME'),
  pass: readFileSync(need('GNOKEY_PASS_FILE'), 'utf8').trim(),
  key: E.GNOKEY_KEY || 'trader',
  remote: E.REMOTE || 'https://rpc.onyx.testnets.gno.land:443',
  chainId: E.CHAINID || 'onyx-1',
  pkgpath: need('PKGPATH'),
});

const log = (...a) => console.log(new Date().toISOString(), ...a);
const now = () => Math.floor(Date.now() / 1000);

function load() {
  try { const s = JSON.parse(readFileSync(CFG.state, 'utf8')); return { usage: s.usage || {}, daily: s.daily || {}, open: s.open || {}, pending: s.pending || {} }; }
  catch { return { usage: {}, daily: {}, open: {}, pending: {} }; }
}
let state = load();
function save(next) {
  state = next;
  writeFileSync(`${CFG.state}.tmp`, JSON.stringify(state), { mode: 0o600 });
  renameSync(`${CFG.state}.tmp`, CFG.state);
}

let queue = Promise.resolve();
let waiting = 0;
function serial(job, counted = true) {
  if (counted) waiting += 1;
  const run = queue.then(job).finally(() => { if (counted) waiting -= 1; });
  queue = run.catch(() => {});
  return run;
}

const gnot = async () => parseUgnot(await gno.abci(`bank/balances/${CFG.address}`, ''));
const chainPositions = async () => parseRows(qevalString(await gno.qeval(`PerpsOf("${CFG.address}")`))).map((r) => ({ id: Number(r[0]), ticker: r[1], closing: Number(r[11] || 0), waitsOpen: r[13] === '1' }));
const orderStatus = async (id) => qevalString(await gno.qeval(`OrderStatus(${Number(id)})`));
const demoBook = async () => ({
  perps: parseRows(qevalString(await gno.qeval(`PerpsOf("${CFG.address}")`))),
  orders: parseRows(qevalString(await gno.qeval(`OrdersOf("${CFG.address}")`))),
});
const isFresh = async (ticker) => /\btrue\b/.test(await gno.qeval(`IsFresh("${ticker}")`));

class Refusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

let waitingOpen = new Set();
let chainPending = 0;
const pendingLimit = async () => (chainPending ||= qevalInt(await gno.qeval('MaxPendingOrders()')));

async function open({ ticker, side }, bucket) {
  if (Object.keys(state.open).filter((id) => !waitingOpen.has(Number(id))).length + Object.keys(state.pending).length >= CFG.maxOpen) throw new Refusal(429, 'the demo wallet is busy, try again in a few minutes');
  if (!await isFresh(ticker)) throw new Refusal(409, 'last call has passed: the price feed is quiet');
  if (await gnot() < CFG.gnotStop) throw new Refusal(503, 'the demo wallet is out of gas');
  const book = await demoBook();
  const limit = await pendingLimit();
  if (!limit) throw new Refusal(503, 'the desk is not answering, try again shortly');
  if (book.orders.length >= limit) throw new Refusal(429, 'the demo wallet is busy, try again in a few minutes');
  if (otherSideTaken(book.perps, book.orders, ticker, side)) throw new Refusal(409, `another visitor's demo ${side === 'long' ? 'short' : 'long'} on s${ticker} is still open: try a ${side === 'long' ? 'short' : 'long'} or another market`);
  const room = closedRoom(qevalString(await gno.qeval(`ClosedCapsOf("${CFG.address}","${ticker}")`)), side);
  if (room < CFG.margin * CFG.leverage) throw new Refusal(409, `the room for new ${side}s on s${ticker} is taken until the US market opens: try a ${side === 'long' ? 'short' : 'long'} or another market`);
  const day = takeSlot(state.daily, bucket, now(), CFG.dayRules);
  if (!day.ok) throw new Refusal(429, `that is ${CFG.dayRules.perClient} tries today, come back tomorrow`);
  const slot = takeSlot(state.usage, bucket, now(), CFG.rules);
  save({ ...state, usage: slot.usage, daily: slot.ok ? day.usage : state.daily });
  if (!slot.ok) throw new Refusal(429, slot.reason);
  if (qevalInt(await gno.qeval(`BalanceUSD("${CFG.address}")`)) < CFG.usdFloor) await gno.maketx('FaucetUSD', [], CFG.gas);
  const price = Number((await gno.qeval(`GetPrice("${ticker}")`)).match(/\((\d+) int64\)/)[1]);
  const size = demoSize(price, CFG.margin, CFG.leverage);
  const tx = parseTx(await gno.maketx('OpenPerp', [ticker, side === 'long', size, CFG.margin], CFG.gas));
  const key = newKey();
  save({ ...state, pending: { ...state.pending, [tx.id]: { key, placedAt: now() } } });
  log(`order #${tx.id} ${ticker} ${side}`);
  return { order: tx.id, height: tx.height, hash: tx.hash, key, ticker, side, address: CFG.address, closesInSec: CFG.ttlSec };
}

async function follow() {
  const ids = Object.keys(state.pending);
  if (!ids.length) return;
  const statuses = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await orderStatus(id)])));
  const next = settle(state, statuses, now());
  for (const [id, s] of Object.entries(statuses)) if (s !== 'pending') log(`order #${id} ${s}`);
  save({ ...state, ...next });
}

async function close(id) {
  const tx = parseTx(await gno.maketx('ClosePerp', [id], CFG.gas));
  const { [id]: _closed, ...rest } = state.open;
  save({ ...state, open: rest });
  log(`close requested #${id}`);
  return { height: tx.height, hash: tx.hash };
}

let lastTopUp = 0;
async function sweep() {
  await follow();
  const held = await chainPositions();
  waitingOpen = new Set(held.filter((p) => p.waitsOpen).map((p) => p.id));
  const positions = held.filter((p) => !p.closing);
  save({ ...state, open: adopt(state.open, positions.map((p) => p.id), now()) });
  const due = new Set(expired(state.open, now(), CFG.ttlSec));
  const stale = new Set();
  for (const ticker of new Set(positions.filter((p) => due.has(p.id)).map((p) => p.ticker))) {
    if (!await isFresh(ticker)) stale.add(ticker);
  }
  const closable = positions.filter((p) => due.has(p.id) && !stale.has(p.ticker) && !p.waitsOpen).slice(0, CFG.closesPerSweep);
  for (const { id } of closable) {
    await close(id).catch((e) => log(`close #${id} failed: ${e.message}`));
  }
  if (CFG.faucetUrl && shouldTopUp({ balance: await gnot(), floor: CFG.gnotFloor, now: now(), lastTry: lastTopUp, everySec: 3600 })) {
    lastTopUp = now();
    log(await gno.requestFaucet(CFG.faucetUrl, CFG.address));
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return reject(new Refusal(415, 'send application/json'));
    const chunks = [];
    let bytes = 0;
    req.on('data', (d) => {
      bytes += d.length;
      if (bytes > 256) { reject(new Refusal(413, 'body too large')); return; }
      chunks.push(d);
    });
    req.on('error', reject);
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Refusal(400, 'bad JSON')); } });
  });
}

function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

const parsed = (fn, body) => { try { return fn(body); } catch (e) { throw new Refusal(400, e.message); } };

const claim = claimer();
let attempts = {};

async function admitted(bucket, limit, job) {
  if (waiting >= limit) throw new Refusal(429, 'the demo wallet is busy, try again shortly');
  const release = claim(bucket);
  if (!release) throw new Refusal(429, 'one request at a time, please');
  try { return await job(); } finally { release(); }
}

// Everything that can be refused without the chain is refused here, before the
// queue: the keeper shares this server's RPC allowance.
function requestOpen(wanted, bucket) {
  const quota = takeSlot(state.usage, bucket, now(), CFG.rules);
  if (!quota.ok) throw new Refusal(429, quota.reason);
  if (!takeSlot(state.daily, bucket, now(), CFG.dayRules).ok) throw new Refusal(429, `that is ${CFG.dayRules.perClient} tries today, come back tomorrow`);
  return admitted(bucket, 3, () => {
    const attempt = takeSlot(attempts, bucket, now(), CFG.attemptRules);
    attempts = attempt.usage;
    if (!attempt.ok) throw new Refusal(429, 'too many requests, come back later');
    return serial(() => open(wanted, bucket));
  });
}

let following = null;
const followOnce = () => (following ??= serial(follow, false).finally(() => { following = null; }));

function requestClose({ id, key }, bucket) {
  const mine = () => {
    if (!sameKey(state.open[id]?.key, key)) throw new Refusal(404, 'that position is already closing, closed or not yours');
  };
  if (!holdsKey(state, id, key)) throw new Refusal(404, 'that position is already closing, closed or not yours');
  return admitted(bucket, 6, async () => {
    const attempt = takeSlot(attempts, bucket, now(), CFG.attemptRules);
    attempts = attempt.usage;
    if (!attempt.ok) throw new Refusal(429, 'too many requests, come back later');
    if (!state.open[id] && Object.keys(state.pending).length) await followOnce();
    mine();
    return serial(async () => {
      mine();
      if ((await chainPositions()).some((p) => p.id === Number(id) && p.waitsOpen)) throw new Refusal(409, 'this demo was open at the US close: it closes on the first price after the open');
      return close(id);
    });
  });
}

async function route(req) {
  if (req.method === 'GET' && req.url === '/api/try') return { address: CFG.address, margin: CFG.margin, leverage: CFG.leverage };
  if (req.method !== 'POST') throw new Refusal(404, 'not found');
  const bucket = clientBucket(req.headers['x-client-ip']);
  if (req.url === '/api/try') return requestOpen(parsed(parseOpen, await readJson(req)), bucket);
  if (req.url === '/api/try/close') return requestClose(parsed(parseClose, await readJson(req)), bucket);
  throw new Refusal(404, 'not found');
}

const server = http.createServer((req, res) => {
  route(req).then((body) => reply(res, 200, body)).catch((e) => {
    if (e instanceof Refusal) return reply(res, e.status, { error: e.message });
    log(`${req.method} ${req.url} failed: ${e.message}`);
    const desk = e.message.match(/desk: [^\n"]+/)?.[0];
    reply(res, desk ? 409 : 502, { error: desk || 'the chain did not accept the trade, try again' });
  });
});
server.requestTimeout = 20_000;
server.headersTimeout = 10_000;
server.listen(CFG.port, '127.0.0.1', () => log(`try service on 127.0.0.1:${CFG.port} · ${CFG.address}`));

let sweeping = false;
function tick() {
  if (sweeping) return;
  sweeping = true;
  serial(sweep, false)
    .catch((e) => log(`sweep failed: ${e.message.slice(0, 160)}`))
    .finally(() => (sweeping = false));
}
tick();
setInterval(tick, 60_000);
setInterval(() => { if (Object.keys(state.pending).length) followOnce().catch((e) => log(`follow failed: ${e.message.slice(0, 160)}`)); }, 5_000);
