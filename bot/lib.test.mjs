import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv, qevalString, parseRows, readyLimits, readyStops, quoteBatch, gasFeeFor, qevalInt, pageOffsets, parseUgnot, shouldTopUp, planAttempts, noteResult, dropGone, checkedPrice, parseDollars, regularSession } from './lib.mjs';

test('reads env lines and strips quotes', () => {
  assert.deepEqual(loadEnv('# c\nPOLL_SEC=45\r\nKEY="a b"\nbad line\n'), { POLL_SEC: '45', KEY: 'a b' });
});

test('unwraps a qeval string result', () => {
  assert.equal(qevalString('("1,NVDA,L,100,90" string)'), '1,NVDA,L,100,90');
  assert.equal(qevalString('("" string)'), '');
  assert.equal(qevalString(''), '');
});

test('picks limits whose price was reached', () => {
  const rows = parseRows('1,NVDA,L,100,99;2,NVDA,L,100,101;3,NVDA,S,100,101;4,NVDA,S,100,99');
  assert.deepEqual(readyLimits(rows), ['1', '3']);
});

test('picks stops on either leg and side', () => {
  const rows = parseRows('1,NVDA,L,90,0,89;2,NVDA,L,0,110,111;3,NVDA,L,90,110,100;4,NVDA,S,110,0,111;5,NVDA,S,0,90,89');
  assert.deepEqual(readyStops(rows), ['1', '2', '4', '5']);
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
  assert.deepEqual(planAttempts(['1', '2', '3'], failures, 'limit', 1000, 8, () => 0), ['2', '3']);
  assert.deepEqual(planAttempts(['1', '2', '3'], failures, 'limit', 2000, 8, () => 0), ['2', '3', '1']);
  assert.equal(planAttempts(Array.from({ length: 500 }, (_, i) => String(i)), {}, 'limit', 0, 8).length, 8);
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
  assert.equal(regularSession('REGULAR', 'Closed'), true);
  assert.equal(regularSession('POST', null), false);
  assert.equal(regularSession(null, 'Open'), true);
  assert.equal(regularSession(null, 'After-Hours'), false);
  assert.equal(regularSession(null, null), null);
});
