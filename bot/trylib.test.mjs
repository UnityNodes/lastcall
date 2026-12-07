import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpen, parseClose, clientBucket, takeSlot, demoSize, parseTx, adopt, expired, newKey, sameKey, claimer, settle, holdsKey, otherSideTaken, closedRoom } from './trylib.mjs';

test('accepts only a listed market and side', () => {
  assert.deepEqual(parseOpen({ ticker: 'NVDA', side: 'long', margin: 999 }), { ticker: 'NVDA', side: 'long' });
  assert.throws(() => parseOpen({ ticker: 'NVDA","x', side: 'long' }), /market/);
  assert.throws(() => parseOpen({ ticker: 'NVDA', side: 'buy' }), /side/);
  assert.throws(() => parseOpen(null), /market/);
});

test('closing needs a whole id and a well formed key', () => {
  const key = newKey();
  assert.deepEqual(parseClose({ id: 3, key }), { id: 3, key });
  assert.throws(() => parseClose({ id: '3', key }), /id/);
  assert.throws(() => parseClose({ id: 3, key: 'abc' }), /key/);
  assert.ok(sameKey(key, key));
  assert.ok(!sameKey(key, newKey()));
  assert.ok(!sameKey(undefined, key));
});

test('groups an IPv6 visitor by its /64', () => {
  assert.equal(clientBucket('203.0.113.9'), '203.0.113.9');
  assert.equal(clientBucket('2001:db8:1:2:aaaa::1'), clientBucket('2001:0db8:0001:0002::ffff'));
  assert.equal(clientBucket('2001:db8:1:2::1'), clientBucket('2001:db8:1:ffff::1'));
  assert.notEqual(clientBucket('2001:db8:1::1'), clientBucket('2001:db8:2::1'));
});

test('limits each visitor per hour and everyone per day', () => {
  const rules = { perClient: 2, windowSec: 3600, perDay: 3 };
  let usage = {};
  const take = (who, now) => { const r = takeSlot(usage, who, now, rules); usage = r.usage; return r.ok; };
  assert.ok(take('a', 1000));
  assert.ok(take('a', 1001));
  assert.ok(!take('a', 1002));
  assert.ok(take('b', 1003));
  assert.ok(!take('c', 1004));
  assert.ok(take('a', 86400 + 5000));
});

test('sizes a fixed margin at the quoted price', () => {
  assert.equal(demoSize(200_000_000, 100_000_000, 2), 1_000_000);
  assert.equal(demoSize(138_810_000, 100_000_000, 2), 1_440_818);
});

test('reads the id, height and hash from a gnokey receipt', () => {
  assert.deepEqual(parseTx('(7 uint64)\n\nOK!\nHEIGHT:     1650001\nTX HASH:    ab+/cd=\n'), { id: 7, height: 1650001, hash: 'ab+/cd=' });
});

test('adopts positions found on chain and closes the old ones', () => {
  const open = adopt({ 1: { key: 'k', openedAt: 100 }, 2: { key: 'gone', openedAt: 100 } }, [1, 3], 900);
  assert.deepEqual(Object.keys(open), ['1', '3']);
  assert.equal(open[1].openedAt, 100);
  assert.deepEqual(expired(open, 900, 600), [1]);
});

test('a client holds only one request at a time', () => {
  const claim = claimer();
  const release = claim('a');
  assert.equal(claim('a'), null);
  assert.ok(claim('b'));
  release();
  assert.ok(claim('a'));
});


test('a filled order hands its close key to the position, a refund drops it', () => {
  const pending = { 5: { key: 'a'.repeat(32), placedAt: 1 }, 6: { key: 'b'.repeat(32), placedAt: 1 }, 7: { key: 'c'.repeat(32), placedAt: 1 } };
  const next = settle({ open: {}, pending }, { 5: 'filled:12', 6: 'refunded:price moved', 7: 'pending' }, 100);
  assert.deepEqual(next.open, { 12: { key: 'a'.repeat(32), openedAt: 100 } });
  assert.deepEqual(Object.keys(next.pending), ['7']);
});

test('a close with a key the demo never gave out is refused before it spends an attempt', () => {
  const state = { open: { 5: { key: 'a'.repeat(32) } }, pending: { 9: { key: 'b'.repeat(32) } } };
  assert.equal(holdsKey(state, 5, 'a'.repeat(32)), true);
  assert.equal(holdsKey(state, 7, 'b'.repeat(32)), true);
  assert.equal(holdsKey(state, 5, 'c'.repeat(32)), false);
  assert.equal(holdsKey({ open: {}, pending: {} }, 5, 'a'.repeat(32)), false);
});

test('a try on the side another visitor holds is refused before it spends a slot', () => {
  const perps = [['5', 'NVDA', 'L', '1000']];
  const orders = [['8', 'market', 'TSLA', 'S', '1000'], ['9', 'buy', 'AAPL', 'L', '1000']];
  assert.equal(otherSideTaken(perps, orders, 'NVDA', 'short'), true);
  assert.equal(otherSideTaken(perps, orders, 'NVDA', 'long'), false);
  assert.equal(otherSideTaken(perps, orders, 'TSLA', 'long'), true);
  assert.equal(otherSideTaken(perps, orders, 'AAPL', 'short'), false);
  assert.equal(otherSideTaken([], [], 'MSFT', 'short'), false);
});

test('closedRoom is unlimited while the market is open and the tighter of the account and side room while it is closed', () => {
  assert.equal(closedRoom('0,0,0,2500000000,0,0,25000000000', 'long'), Infinity);
  assert.equal(closedRoom('1,200000000,0,2500000000,24900000000,100000000,25000000000', 'long'), 100000000);
  assert.equal(closedRoom('1,200000000,0,2500000000,24900000000,100000000,25000000000', 'short'), 2500000000);
  assert.equal(closedRoom('', 'long'), Infinity);
});
