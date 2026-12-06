import { test } from 'node:test';
import assert from 'node:assert/strict';
import { floorQty, parseNum, exactPrice } from './format.js';

test('floorQty keeps a balance that is already on the 0.001 grid', () => {
  assert.equal(floorQty(1.001), 1.001);
  assert.equal(floorQty(1.003), 1.003);
  assert.equal(floorQty(0.001999), 0.001);
  for (let i = 1; i <= 20000; i++) assert.equal(floorQty(i / 1000), i / 1000);
});

test('parseNum reads decimal commas, thousands groups and rejects junk', () => {
  assert.equal(parseNum('1,5'), 1.5);
  assert.equal(parseNum('1,500'), 1500);
  assert.equal(parseNum('1,000.5'), 1000.5);
  assert.equal(parseNum(' 250.75 '), 250.75);
  assert.equal(parseNum('.5'), 0.5);
  assert.ok(Number.isNaN(parseNum('abc')));
  assert.ok(Number.isNaN(parseNum('1.2.3')));
  assert.ok(Number.isNaN(parseNum('')));
});

test('exactPrice shows a stop as stored instead of rounding it to cents', () => {
  assert.equal(exactPrice(123.456), '123.456');
  assert.equal(exactPrice(150), '150');
});
