import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeChapter, clock } from './chapters.js';

const CH = [0, 9.5, 20, 34.6];

test('the active chapter is the last one that has started', () => {
  assert.equal(activeChapter(CH, 0), 0);
  assert.equal(activeChapter(CH, 9.4), 0);
  assert.equal(activeChapter(CH, 9.5), 1);
  assert.equal(activeChapter(CH, 120), 3);
});

test('a time before the first chapter or not a number points at the first', () => {
  assert.equal(activeChapter(CH, -1), 0);
  assert.equal(activeChapter(CH, NaN), 0);
});

test('clock shows minutes and zero-padded seconds', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(9.9), '0:09');
  assert.equal(clock(96.9), '1:36');
  assert.equal(clock(NaN), '0:00');
});
