import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGno } from './gno.mjs';

const answer = (text) => ({ json: async () => ({ result: { response: { ResponseBase: { Error: null, Data: Buffer.from(text).toString('base64') } } } }) });
const refusal = (log) => ({ json: async () => ({ result: { response: { ResponseBase: { Error: { msg: 'x' }, Log: log } } } }) });

function withFetch(handler, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push(url); return handler(url, opts); };
  return fn(calls).finally(() => { globalThis.fetch = real; });
}

const gnoOn = (remotes) => createGno({ gnokey: 'gnokey', home: '/x', pass: 'p', key: 'k', remotes, chainId: 'onyx-1', pkgpath: 'gno.land/r/x' });

test('a read that the first RPC cannot answer is served by the second, which the next read uses directly', () =>
  withFetch(async (url) => { if (url === 'https://a') throw new TypeError('fetch failed'); return answer('(true bool)'); }, async (calls) => {
    const gno = gnoOn(['https://a', 'https://b']);
    assert.equal(await gno.qeval('IsMarketOpen()'), '(true bool)');
    assert.deepEqual(calls, ['https://a', 'https://b']);
    await gno.qeval('IsMarketOpen()');
    assert.deepEqual(calls, ['https://a', 'https://b', 'https://b']);
  }));

test('a realm refusal is returned as is without trying another RPC', () =>
  withFetch(async () => refusal('desk: no such ticker'), async (calls) => {
    const gno = gnoOn(['https://a', 'https://b']);
    await assert.rejects(gno.qeval('GetPrice("X")'), /desk: no such ticker/);
    assert.deepEqual(calls, ['https://a']);
  }));

test('when every RPC fails the last RPC error is raised', () =>
  withFetch(async () => { throw new Error('The operation was aborted due to timeout'); }, async (calls) => {
    const gno = gnoOn(['https://a', 'https://b']);
    await assert.rejects(gno.qeval('IsMarketOpen()'), /aborted due to timeout/);
    assert.deepEqual(calls, ['https://a', 'https://b']);
  }));
