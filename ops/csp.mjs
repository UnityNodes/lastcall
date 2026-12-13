import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCES = {
  script: ["'self'", 'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/', 'https://cdn.jsdelivr.net/npm/lenis@1.1.13/', 'https://cdn.jsdelivr.net/npm/three@0.160.0/', 'chrome-extension:', 'moz-extension:'],
  connect: ["'self'", 'https://rpc.onyx.testnets.gno.land', 'https://onyx.rpc.onbloc.xyz', 'https://gno-onyx-rpc.bonynode.online', 'https://indexer.onyx.testnets.gno.land'],
};

export function inlineHashes(html) {
  const out = [];
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
    if (/\ssrc=/.test(m[1] || '') || !m[2]) continue;
    out.push(`'sha256-${createHash('sha256').update(m[2]).digest('base64')}'`);
  }
  return out;
}

export function policy(hashes) {
  return [
    "default-src 'self'",
    `script-src ${[...SOURCES.script, ...new Set(hashes)].join(' ')}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src ${SOURCES.connect.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export const withPolicy = (caddy, csp) => {
  if (!caddy.includes('__CSP__')) throw new Error('the Caddy file has no __CSP__ placeholder');
  return caddy.replace('__CSP__', csp);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dist, caddyFile] = process.argv.slice(2);
  if (!dist || !caddyFile) throw new Error('usage: node ops/csp.mjs <dist dir> <caddy file>');
  const pages = readdirSync(dist).filter((f) => f.endsWith('.html'));
  if (!pages.length) throw new Error(`no pages in ${dist}`);
  const hashes = pages.flatMap((f) => inlineHashes(readFileSync(join(dist, f), 'utf8')));
  process.stdout.write(withPolicy(readFileSync(caddyFile, 'utf8'), policy(hashes)));
}
