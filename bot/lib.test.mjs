import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv, qevalString, parseRows, idsOf, oldestFirst, largestFirst, nextSlot, observedAtOf, nextRegularSlot, quoteBatch, gasFeeFor, qevalInt, pageOffsets, parseUgnot, shouldTopUp, planAttempts, batchesOf, batchGas, noteResult, dropGone, checkedPrice, parseDollars, closeOnDay, regularSession, requestQuery, latestHeightOf, gasPriceOf, soloPriceOk, spendEarly } from './lib.mjs';

test('reads env lines and strips quotes', () => {
  assert.deepEqual(loadEnv('# c\nPOLL_SEC=45\r\nKEY="a b"\nbad line\n'), { POLL_SEC: '45', KEY: 'a b' });
});

test('unwraps a qeval string result', () => {
  assert.equal(qevalString('("1,NVDA,L,100,90" string)'), '1,NVDA,L,100,90');
  assert.equal(qevalString('("" string)'), '');
  assert.equal(qevalString(''), '');
});

test('takes the ids from a ready list', () => {
  assert.deepEqual(idsOf(parseRows('4;7;12')), ['4', '7', '12']);
  assert.deepEqual(idsOf(parseRows('')), []);
});

test('cycles start on the wall clock so updaters quote together', () => {
  assert.equal(nextSlot(1_000_030_500, 60), 1_000_080_000);
  assert.equal(nextSlot(1_000_020_000, 60), 1_000_080_000);
  assert.equal(nextSlot(1_000_000_000, 300), 1_000_200_000);
});

test('reads the observation time of a desk price', () => {
  assert.equal(observedAtOf('(138810000 int64)\n(1796506244 int64)'), 1796506244);
  assert.equal(observedAtOf(''), 0);
});

test('batches only positive quotes', () => {
  assert.equal(quoteBatch({ NVDA: 190000000, AAPL: 0 }), 'NVDA:190000000');
  assert.equal(quoteBatch({}), '');
});

test('pays a fee proportional to gas at the chain price', () => {
  assert.equal(gasFeeFor(20_000_000), '24000ugnot');
});

test('reads a ugnot balance', () => {
  assert.equal(parseUgnot('"36909800ugnot"'), 36909800);
  assert.equal(parseUgnot('""'), 0);
});

test('asks the faucet only when low and not too often', () => {
  const base = { balance: 10, floor: 20, now: 10_000, lastTry: 0, everySec: 3600 };
  assert.equal(shouldTopUp(base), true);
  assert.equal(shouldTopUp({ ...base, balance: 30 }), false);
  assert.equal(shouldTopUp({ ...base, lastTry: 9_000 }), false);
});

test('pages the open lists', () => {
  assert.equal(qevalInt('(401 int)'), 401);
  assert.equal(qevalInt('(9000000 int64)'), 9000000);
  assert.equal(qevalInt(''), 0);
  assert.deepEqual(pageOffsets(401, 200), [0, 200, 400]);
  assert.deepEqual(pageOffsets(0, 200), []);
});

test('execution is bounded and puts untried ids before failed ones', () => {
  const failures = noteResult({}, 'limit:1', false, 1000);
  assert.deepEqual(planAttempts(['1', '2', '3'], failures, 'limit', 1000, 8), ['2', '3']);
  assert.deepEqual(planAttempts(['1', '2', '3'], failures, 'limit', 2000, 8), ['2', '3', '1']);
  assert.equal(planAttempts(Array.from({ length: 500 }, (_, i) => String(i)), {}, 'limit', 0, 8).length, 8);
});

test('untried ids go oldest first, so a burst of new orders cannot push an older one past its price', () => {
  assert.deepEqual(planAttempts(oldestFirst(parseRows('30;4;12;100')), {}, 'order', 0, 3), ['4', '12', '30']);
});

test('risk actions go largest first, so dust positions cannot hold back a big one', () => {
  const ids = largestFirst(parseRows('3,100;9,1000000;5,5000;7,1000000;;'));
  assert.deepEqual(ids, ['7', '9', '5', '3']);
  assert.deepEqual(planAttempts(ids, { 'delever:9': { n: 1, nextAt: 0 } }, 'delever', 10, 8), ['7', '5', '3', '9']);
  assert.deepEqual(batchesOf(ids, 2), [['7', '9'], ['5', '3']]);
});

test('ready ids are filled in batches, oldest first, with gas for each id', () => {
  assert.deepEqual(batchesOf(oldestFirst(parseRows('9;2;30;11;5')), 2), [['2', '5'], ['9', '11'], ['30']]);
  assert.deepEqual(batchesOf([], 25), []);
  assert.equal(batchGas(3, 20_000_000, 25_000_000), 95_000_000);
});

test('failed ids wait longer each time, up to an hour, and success forgets them', () => {
  let failures = {};
  for (let i = 0; i < 10; i++) failures = noteResult(failures, 'stop:7', false, 0);
  assert.equal(failures['stop:7'].nextAt, 3600);
  assert.deepEqual(noteResult(failures, 'stop:7', true, 0), {});
});

test('ids that are no longer ready are forgotten, per label', () => {
  const failures = noteResult(noteResult({}, 'stop:7', false, 0), 'limit:7', false, 0);
  assert.deepEqual(Object.keys(dropGone(failures, 'stop', [])), ['limit:7']);
});


test('pushes the first source only when the second does not contradict it', () => {
  assert.equal(checkedPrice(100, 101, 0.02), 100);
  assert.equal(checkedPrice(100, 110, 0.02), null);
  assert.equal(checkedPrice(100, null, 0.02), 100);
  assert.equal(checkedPrice(null, 99, 0.02), 99);
  assert.equal(checkedPrice(null, null, 0.02), null);
});

test('reads a Nasdaq dollar string', () => {
  assert.equal(parseDollars('$1,138.63'), 1138.63);
  assert.equal(parseDollars('N/A'), null);
  assert.equal(parseDollars(undefined), null);
});

test('market is open only in the regular session', () => {
  const period = { start: 1000, end: 2000 };
  assert.equal(regularSession(period, 'Closed', 1500), true);
  assert.equal(regularSession(period, 'Open', 2000), false);
  assert.equal(regularSession(period, 'Open', 999), false);
  assert.equal(regularSession(null, 'Open', 1500), true);
  assert.equal(regularSession({}, 'After-Hours', 1500), false);
  assert.equal(regularSession(null, null, 1500), null);
});

test('asks the indexer only for requests that wait for a price', () => {
  const q = requestQuery();
  assert.match(q, /type: \{ eq: "OrderPlace" \}/);
  assert.match(q, /type: \{ eq: "CloseRequest" \}/);
  assert.match(q, /limit: 1/);
});

test('reads the newest request height', () => {
  assert.equal(latestHeightOf({ data: { getTransactions: [{ block_height: 1651904 }] } }), 1651904);
  assert.equal(latestHeightOf({ data: { getTransactions: null } }), 0);
  assert.throws(() => latestHeightOf({ errors: [{ message: 'bad filter' }] }), /bad filter/);
});

test('gasPriceOf reads the chain gas price and fees scale with it', () => {
  const p = gasPriceOf('{"gas":"1000","price":"2ugnot"}');
  assert.deepEqual(p, { gas: 1000, ugnot: 2 });
  assert.equal(gasFeeFor(20_000_000, p), '48000ugnot');
  assert.equal(gasPriceOf('not json'), null);
  assert.equal(gasPriceOf('{"gas":"0","price":"1ugnot"}'), null);
});

test('soloPriceOk refuses a single-source price far from the desk', () => {
  assert.equal(soloPriceOk(1.3881, 138.81, 0.1), false);
  assert.equal(soloPriceOk(140, 138.81, 0.1), true);
  assert.equal(soloPriceOk(140, 0, 0.1), true);
});

test('spendEarly allows a few early quotes an hour and forgets old ones', () => {
  let times = [];
  for (let i = 0; i < 3; i++) times = spendEarly(times, 100 + i, 3).times;
  assert.equal(spendEarly(times, 200, 3).ok, false);
  assert.equal(spendEarly(times, 100 + 3600, 3).ok, true);
});

test('the regular slot right after an early cycle is skipped by both updaters', () => {
  const at = (hms) => Date.UTC(2026, 11, 6, ...hms.split(':').map(Number)) / 1000;
  const early = at('12:17:42');
  assert.equal(nextRegularSlot(at('12:17:55') * 1000, early, 540) / 1000, at('12:27:00'));
  assert.equal(nextRegularSlot(at('12:18:05') * 1000, early, 540) / 1000, at('12:27:00'));
  assert.equal(nextRegularSlot(at('12:17:55') * 1000, early, 60) / 1000, at('12:19:00'));
  assert.equal(nextRegularSlot(at('12:18:00') * 1000 + 300, at('12:18:00'), 60) / 1000, at('12:19:00'));
  assert.equal(nextRegularSlot(at('12:20:30') * 1000, at('12:18:00'), 60) / 1000, at('12:21:00'));
  assert.equal(nextRegularSlot(at('12:17:55') * 1000, 0, 540) / 1000, at('12:18:00'));
});

test('the next quote never comes so late that the last one goes stale', () => {
  const at = (hms) => Date.UTC(2026, 11, 6, ...hms.split(':').map(Number)) / 1000;
  const bound = { gridSec: 30, withinSec: 480 };
  assert.equal(nextRegularSlot(at('12:22:43') * 1000, at('12:22:42'), 480, bound) / 1000, at('12:30:30'));
  assert.equal(nextRegularSlot(at('12:16:01') * 1000, at('12:16:00'), 480, bound) / 1000, at('12:24:00'));
  assert.equal(nextRegularSlot(at('12:20:30') * 1000, at('12:18:00'), 60, bound) / 1000, at('12:21:00'));
  assert.equal(nextRegularSlot(at('12:17:55') * 1000, 0, 480, bound) / 1000, at('12:24:00'));
  for (let offset = 0; offset < 480; offset += 30) {
    const last = at('12:16:00') + offset + 12;
    assert.ok(nextRegularSlot((last + 1) * 1000, last, 480, bound) / 1000 - last <= 480, `offset ${offset}`);
  }
});

test('two updaters whose early quotes start a few seconds apart still quote together', () => {
  const at = (hms) => Date.UTC(2026, 11, 6, ...hms.split(':').map(Number)) / 1000;
  const bound = { gridSec: 30, withinSec: 480 };
  for (let tick = 0; tick < 480; tick += 30) {
    const a = at('12:16:00') + tick + 12;
    const b = a + 3;
    assert.equal(nextRegularSlot((a + 1) * 1000, a, 480, bound), nextRegularSlot((b + 1) * 1000, b, 480, bound), `tick ${tick}`);
  }
});

test('a closed market quotes the official close of the last session, or nothing', () => {
  const rows = [{ date: '12/04/2026', close: '$138.81' }, { date: '12/03/2026', close: '$150.57' }];
  assert.equal(closeOnDay('Dec 4, 2026', rows), 138.81);
  assert.equal(closeOnDay('Dec 4, 2026 7:59 PM ET', rows), 138.81);
  assert.equal(closeOnDay('DEC 4, 2026', rows), 138.81);
  assert.equal(closeOnDay('December 4, 2026', rows), 138.81);
  assert.equal(closeOnDay('Foo 4, 2026', rows), null);
  assert.equal(closeOnDay('Dec 7, 2026 8:01 AM ET', rows), null);
  assert.equal(closeOnDay(null, rows), null);
  assert.equal(closeOnDay('Dec 4, 2026', []), null);
});
