import { test } from 'node:test';
import assert from 'node:assert/strict';
import { knownTicker, refundReason } from './markets.js';

test('knownTicker keeps a listed ticker in any case', () => {
  assert.equal(knownTicker('tsla'), 'TSLA');
});

test('knownTicker replaces markup or an unknown ticker with the first market', () => {
  assert.equal(knownTicker('<IMG SRC=X ONERROR=alert(1)>'), 'NVDA');
  assert.equal(knownTicker('GME'), 'NVDA');
  assert.equal(knownTicker(null), 'NVDA');
});

test('refundReason explains each realm refund in words', () => {
  assert.match(refundReason('refunded:price moved'), /moved more than 2%/);
  assert.match(refundReason('refunded:expired'), /expired/);
  assert.match(refundReason('refunded:missed the next price'), /next price/);
  assert.match(refundReason('refunded:skew impact moves the fill past the limit'), /skew impact/);
  assert.match(refundReason('refunded:open-interest cap'), /open-interest cap/);
  assert.equal(refundReason('refunded:something new'), 'something new');
});

test('refundReason is silent for fills, pending orders and the owner cancelling', () => {
  assert.equal(refundReason('filled:3'), null);
  assert.equal(refundReason('pending'), null);
  assert.equal(refundReason('refunded:cancel'), null);
});
