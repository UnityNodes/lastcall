import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRpcHealth } from './rpchealth.js';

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
