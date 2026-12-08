import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problemsOf, nextStreaks, alertsToSend, faucetDue, journalHits, discordBody, UGNOT } from './watchlib.mjs';

test('a healthy desk has no problems', () => {
  const p = problemsOf({
    units: { 'lastcall-keeper': 'active', caddy: 'active' },
    fresh: { NVDA: true },
    balances: { keeper: 150 * UGNOT },
    floors: { keeper: 20 * UGNOT },
    http: { '/': 200 },
    failStreak: { 'fresh:NVDA': 0 },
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

test('a stale price alerts only on the second stale check in a row', () => {
  const once = nextStreaks({}, { NVDA: false, AAPL: true });
  assert.equal(problemsOf({ fresh: { NVDA: false }, failStreak: once }).length, 0);
  const twice = nextStreaks(once, { NVDA: false, AAPL: true });
  assert.deepEqual(problemsOf({ fresh: { NVDA: false }, failStreak: twice }).map((p) => p.key), ['fresh:NVDA']);
  assert.equal(nextStreaks(twice, { NVDA: true })['fresh:NVDA'], 0);
  assert.equal(nextStreaks(twice, { NVDA: null })['fresh:NVDA'], 0);
});

test('an open problem repeats once an hour and a cleared one is reported as recovered', () => {
  const p = [{ key: 'unit:caddy', msg: 'caddy is failed' }];
  const first = alertsToSend(p, {}, 1000, 3600);
  assert.equal(first.send.length, 1);
  const again = alertsToSend(p, first.sent, 2000, 3600);
  assert.equal(again.send.length, 0);
  assert.equal(again.sent['unit:caddy'], 1000);
  assert.equal(alertsToSend(p, again.sent, 4601, 3600).send.length, 1);
  const cleared = alertsToSend([], again.sent, 2100, 3600);
  assert.deepEqual(cleared.recovered, ['unit:caddy']);
  assert.deepEqual(cleared.sent, {});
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
  assert.match(p[0].msg, /Onyx RPC unreachable \(status 502\)/);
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

test('a price push refused by the realm stays its own problem', () => {
  const hits = journalHits('lastcall-quoter', 'x: 2026-12-08T10:00:00Z SetPrices failed (try 3/3): desk: quote too old');
  assert.deepEqual(hits.map((h) => h.kind), ['setprices']);
  assert.deepEqual(problemsOf({ rpc: { ok: true }, journal: hits }).map((x) => x.key), ['log:lastcall-quoter:setprices']);
});
