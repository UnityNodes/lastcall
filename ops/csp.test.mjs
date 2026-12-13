import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inlineHashes, policy, withPolicy } from './csp.mjs';

test('every inline script gets its own hash and scripts with src do not', () => {
  const html = '<script>a()</script><script type="importmap">{"imports":{}}</script><script src="/x.js"></script><script type="module" src="/y.js"></script>';
  const hashes = inlineHashes(html);
  assert.equal(hashes.length, 2);
  assert.match(hashes[0], /^'sha256-[A-Za-z0-9+/]+=*'$/);
  assert.notEqual(hashes[0], hashes[1]);
});

test('the policy allows only the desk, the gno endpoints and pinned script paths', () => {
  const csp = policy(["'sha256-abc='", "'sha256-abc='"]);
  assert.equal(csp.match(/'sha256-abc='/g).length, 1);
  assert.match(csp, /connect-src 'self' https:\/\/rpc\.onyx\.testnets\.gno\.land https:\/\/onyx\.rpc\.onbloc\.xyz https:\/\/gno-onyx-rpc\.bonynode\.online https:\/\/indexer\.onyx\.testnets\.gno\.land;/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-eval|script-src[^;]*unsafe-inline/);
});

test('the Caddy file must carry the placeholder', () => {
  assert.equal(withPolicy('a "__CSP__" b', 'X'), 'a "X" b');
  assert.throws(() => withPolicy('no placeholder', 'X'));
});
