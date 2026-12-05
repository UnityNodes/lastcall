import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastCallState } from './lastcall.js';

test('counts down to the deadline', () => {
  assert.deepEqual(lastCallState(1600, 1000), { label: 'Last call in', text: '10:00', tone: 'pos' });
  assert.equal(lastCallState(1600, 1535.4).text, '1:04');
});

test('warns in the last two minutes and reports a passed call', () => {
  assert.equal(lastCallState(1600, 1500).tone, 'warn');
  assert.deepEqual(lastCallState(1600, 1600), { label: 'Last call in', text: '0:00', tone: 'warn' });
  assert.deepEqual(lastCallState(1600, 1601), { label: 'Last call', text: 'passed', tone: 'neg' });
});

test('shows nothing before the first quote', () => {
  assert.equal(lastCallState(0, 1000).text, '—');
});
