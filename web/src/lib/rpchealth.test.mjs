import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRpcHealth, remoteOrder } from './rpchealth.js';

test('the RPC is shown as down only after two failed reads in a row', () => {
  const one = nextRpcHealth(undefined, false);
  assert.equal(one.down, false);
  const two = nextRpcHealth(one, false);
  assert.equal(two.down, true);
  assert.deepEqual(nextRpcHealth(two, true), { fails: 0, down: false });
});

test('a failed read between good ones never shows the RPC as down', () => {
  let h = nextRpcHealth(undefined, true);
  h = nextRpcHealth(h, false);
  h = nextRpcHealth(h, true);
  h = nextRpcHealth(h, false);
  assert.equal(h.down, false);
});

test('the page stays on the RPC that answered and tries the first one again after a while', () => {
  assert.deepEqual(remoteOrder(2, 0, 0, 1000, 300_000), [0, 1]);
  assert.deepEqual(remoteOrder(2, 1, 1000, 2000, 300_000), [1, 0]);
  assert.deepEqual(remoteOrder(2, 1, 1000, 301_000, 300_000), [0, 1]);
});
