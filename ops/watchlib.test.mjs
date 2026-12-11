import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problemsOf, alertsToSend, sessionOpen, ONYX_ALERT_AFTER, faucetDue, journalHits, discordBody, UGNOT } from './watchlib.mjs';

test('a healthy desk has no problems', () => {
  const p = problemsOf({
    units: { 'lastcall-keeper': 'active', caddy: 'active' },
    fresh: { NVDA: true },
    balances: { keeper: 150 * UGNOT },
    floors: { keeper: 20 * UGNOT },
    http: { '/': 200 },
  });
  assert.deepEqual(p, []);
});

test('a dead unit, a low key, an unreadable balance and a bad route each raise one problem', () => {
  const keys = problemsOf({
    units: { 'lastcall-quoter': 'failed' },
    balances: { quoter: 12 * UGNOT, demo: null },
    floors: { quoter: 20 * UGNOT, demo: 8 * UGNOT },
    http: { '/api/try': 502, '/': null },
  }).map((p) => p.key);
  assert.deepEqual(keys, ['unit:lastcall-quoter', 'bal:quoter', 'bal:demo', 'http:/api/try', 'http:/']);
});

const run = (checks, start = {}) => checks.reduce((st, problems, i) => {
  const r = alertsToSend({ problems, ...st, nowSec: 1000 + i * 300, repeatSec: 4 * 3600 });
  return { ...r, log: [...(st.log ?? []), { send: r.send.map((p) => p.key), recovered: r.recovered }] };
}, start);

test('a stale price alerts only on the second stale check in a row', () => {
  const stale = problemsOf({ fresh: { NVDA: false, AAPL: true } });
  const out = run([stale, [], stale, stale]).log;
  assert.deepEqual(out.map((c) => c.send), [[], [], [], ['fresh:NVDA']]);
  assert.deepEqual(problemsOf({ fresh: { NVDA: null } }), []);
});

test('an Onyx outage alerts only after two hours and once', () => {
  const down = problemsOf({ rpc: { ok: false, detail: 'status 502' }, balances: { demo: null } });
  const short = run([...Array(ONYX_ALERT_AFTER - 1).fill(down), [], []]).log;
  assert.deepEqual(short.flatMap((c) => [...c.send, ...c.recovered]), []);
  const long = run(Array(ONYX_ALERT_AFTER + 2).fill(down)).log;
  assert.deepEqual(long.flatMap((c) => c.send), ['rpc']);
  assert.ok(ONYX_ALERT_AFTER * 5 >= 120);
});

test('a stale price, unreadable balance or refused push during or just after an Onyx outage stays quiet', () => {
  const hits = journalHits('lastcall-quoter', 'x: 2026-12-08T10:00:00Z SetPrices failed (try 3/3): Data: unauthorized error');
  const during = problemsOf({ rpc: { ok: false, detail: 'status 502' }, fresh: { NVDA: false }, balances: { demo: null }, journal: hits });
  assert.deepEqual(during.map((p) => p.key), ['rpc']);
  const after = problemsOf({ rpc: { ok: true }, fresh: { NVDA: false }, balances: { demo: null }, journal: hits, onyxRecent: true });
  assert.deepEqual(after, []);
  const calm = problemsOf({ rpc: { ok: true }, fresh: { NVDA: false }, balances: { demo: null }, journal: hits });
  assert.deepEqual(calm.map((p) => p.key), ['fresh:NVDA', 'bal:demo', 'log:lastcall-quoter:setprices']);
});

test('a recovery is reported after two clean checks and a blip does not re-alert', () => {
  const down = problemsOf({ units: { caddy: 'failed' } });
  const out = run([down, down, [], down, [], []]).log;
  assert.deepEqual(out.map((c) => c.send), [[], ['unit:caddy'], [], [], [], []]);
  assert.deepEqual(out.map((c) => c.recovered), [[], [], [], [], [], ['unit:caddy']]);
});

test('a problem that never alerted is never reported as recovered', () => {
  const blip = problemsOf({ balances: { demo: null } });
  assert.deepEqual(run([blip, blip, [], [], []]).log.flatMap((c) => [...c.send, ...c.recovered]), []);
});

test('a low key alerts on the first check', () => {
  const low = problemsOf({ balances: { keeper: 5 * UGNOT }, floors: { keeper: 20 * UGNOT } });
  assert.deepEqual(run([low]).log[0].send, ['bal:keeper']);
});

test('an open problem repeats once per window', () => {
  const p = [{ key: 'unit:caddy', msg: 'caddy is failed' }];
  const first = alertsToSend({ problems: p, nowSec: 1000, repeatSec: 3600 });
  assert.equal(first.send.length, 1);
  const again = alertsToSend({ problems: p, ...first, nowSec: 2000, repeatSec: 3600 });
  assert.equal(again.send.length, 0);
  assert.equal(again.sent['unit:caddy'], 1000);
  assert.equal(alertsToSend({ problems: p, ...again, nowSec: 4601, repeatSec: 3600 }).send.length, 1);
});

test('the faucet is asked below the keep level at most once per window', () => {
  const base = { keepAbove: 60 * UGNOT, nowSec: 100_000, everySec: 21_600 };
  assert.equal(faucetDue({ ...base, ugnot: 32 * UGNOT }), true);
  assert.equal(faucetDue({ ...base, ugnot: 32 * UGNOT, lastTry: 90_000 }), false);
  assert.equal(faucetDue({ ...base, ugnot: 32 * UGNOT, lastTry: 70_000 }), true);
  assert.equal(faucetDue({ ...base, ugnot: 80 * UGNOT }), false);
  assert.equal(faucetDue({ ...base, ugnot: null }), false);
});

test('journal lines for a failed price push and a faucet refusal become problems', () => {
  const text = [
    'Dec 07 05:49:17 host node[1]: 2026-12-07T05:49:17Z quoted NVDA $138.81',
    'Dec 07 05:50:00 host node[1]: 2026-12-07T05:50:00Z SetPrices failed (try 3/3): rpc: no response',
    'Dec 07 05:51:00 host node[1]: 2026-12-07T05:51:00Z faucet 429 {"error":"rate limited"}',
  ].join('\n');
  const hits = journalHits('lastcall-quoter', text);
  assert.deepEqual(hits.map((h) => h.kind), ['rpc', 'faucet']);
  assert.match(hits[0].text, /^2026-12-07T05:50:00Z SetPrices failed/);
  assert.deepEqual(journalHits('lastcall-keeper', 'quoted NVDA $1\nSetPrices failed (try 1/3)'), []);
});

test('the Discord message lists new problems and recoveries within the length limit', () => {
  const body = discordBody([{ key: 'a', msg: 'caddy is failed' }], ['bal:demo'], 'srv');
  assert.equal(body.username, 'LastCall watch');
  assert.match(body.content, /caddy is failed/);
  assert.match(body.content, /recovered: bal:demo/);
  const long = discordBody(Array.from({ length: 200 }, (_, i) => ({ key: `k${i}`, msg: 'x'.repeat(40) })), [], 'srv');
  assert.ok(long.content.length <= 1900);
});

test('an unreachable Onyx RPC raises one problem instead of one per key and per bot', () => {
  const text = [
    'Dec 08 10:03:20 host node[1]: 2026-12-08T10:03:20.523Z SetPrices failed (try 3/3): Data: unable to call RPC method abci_query, invalid status code received, 502',
  ].join('\n');
  const hits = ['lastcall-keeper', 'lastcall-quoter'].flatMap((u) => journalHits(u, text));
  assert.deepEqual(hits.map((h) => h.kind), ['rpc', 'rpc']);
  const p = problemsOf({
    rpc: { ok: false, detail: 'status 502' },
    units: { caddy: 'active' },
    fresh: { NVDA: null },
    balances: { keeper: null, quoter: null, demo: null, deploy: null },
    floors: { keeper: 20 * UGNOT },
    journal: hits,
  });
  assert.deepEqual(p.map((x) => x.key), ['rpc']);
  assert.match(p[0].msg, /Onyx RPC has been down or the chain behind for hours \(status 502\)/);
});

test('RPC errors left in the bot journal still fold into the RPC problem once the RPC answers again', () => {
  const hits = journalHits('lastcall-keeper', 'x: 2026-12-08T10:09:47Z SetPrices failed (try 3/3): Data: unable to call RPC method abci_query, invalid status code received, 504');
  const p = problemsOf({ rpc: { ok: true }, balances: { demo: null }, journal: hits });
  assert.deepEqual(p.map((x) => x.key), ['rpc']);
  assert.match(p[0].msg, /504/);
});

test('an unreadable balance with the RPC healthy is still its own problem', () => {
  assert.deepEqual(problemsOf({ rpc: { ok: true }, balances: { demo: null } }).map((x) => x.key), ['bal:demo']);
});

test('a chain whose block time lags, or a duplicate tx, folds into the Onyx problem', () => {
  const text = [
    'x: 2026-12-10T19:00:09Z SetPrices failed (try 3/3): desk: observation is in the future',
    'x: 2026-12-09T15:46:20Z SetPrices failed (try 3/3): Data: RPC error -32603 - Internal error: error on broadcastTxCommit: Tx already exists in cache',
  ].join('\n');
  assert.deepEqual(journalHits('lastcall-witness', text).map((h) => h.kind), ['rpc']);
});

test('a price push refused by the realm stays its own problem', () => {
  const hits = journalHits('lastcall-quoter', 'x: 2026-12-08T10:00:00Z SetPrices failed (try 3/3): desk: quote too old');
  assert.deepEqual(hits.map((h) => h.kind), ['setprices']);
  assert.deepEqual(problemsOf({ rpc: { ok: true }, journal: hits }).map((x) => x.key), ['log:lastcall-quoter:setprices']);
});

test('a desk that missed the open or the close alerts after two checks while Onyx is calm', () => {
  const missedOpen = problemsOf({ market: { session: true, open: false } });
  assert.deepEqual(missedOpen.map((p) => p.key), ['market']);
  assert.match(missedOpen[0].msg, /open votes did not land/);
  assert.match(problemsOf({ market: { session: false, open: true } })[0].msg, /close votes did not land/);
  assert.deepEqual(run([missedOpen, missedOpen]).log.map((c) => c.send), [[], ['market']]);
});

test('the desk market state is not judged while Onyx is down or the session is unknown', () => {
  assert.deepEqual(problemsOf({ market: { session: true, open: false }, onyxRecent: true }), []);
  assert.deepEqual(problemsOf({ market: { session: null, open: false } }), []);
  assert.deepEqual(problemsOf({ market: { session: true, open: true } }), []);
});

test('the US session is read from the regular trading period', () => {
  const period = { start: 1000, end: 24400 };
  assert.equal(sessionOpen(period, 999), false);
  assert.equal(sessionOpen(period, 1000), true);
  assert.equal(sessionOpen(period, 24400), false);
  assert.equal(sessionOpen(null, 1000), null);
});
