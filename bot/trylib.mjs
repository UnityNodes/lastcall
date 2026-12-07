import { randomBytes, timingSafeEqual } from 'node:crypto';

export const TICKERS = ['NVDA', 'AAPL', 'TSLA', 'MSFT', 'AMZN'];
const SIDES = ['long', 'short'];

export function parseOpen(body) {
  const { ticker, side } = body ?? {};
  if (!TICKERS.includes(ticker)) throw new Error('unknown market');
  if (!SIDES.includes(side)) throw new Error('side must be long or short');
  return { ticker, side };
}

export function parseClose(body) {
  const { id, key } = body ?? {};
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('bad position id');
  if (typeof key !== 'string' || !/^[0-9a-f]{32}$/.test(key)) throw new Error('bad close key');
  return { id, key };
}

export const newKey = () => randomBytes(16).toString('hex');

export const sameKey = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const holdsKey = (state, id, key) =>
  sameKey(state.open[id]?.key, key) || Object.values(state.pending).some((p) => sameKey(p.key, key));

export function otherSideTaken(perpRows, orderRows, ticker, side) {
  const other = side === 'long' ? 'S' : 'L';
  return perpRows.some((r) => r[1] === ticker && r[2] === other)
    || orderRows.some((r) => r[1] !== 'buy' && r[1] !== 'sell' && r[2] === ticker && r[3] === other);
}

export function closedRoom(capsRow, side) {
  const [closed, acctLong, acctShort, acctCap, sideLong, sideShort, sideCap] = String(capsRow || '').split(',').map(Number);
  if (closed !== 1) return Infinity;
  const long = side === 'long';
  return Math.max(0, Math.min(acctCap - (long ? acctLong : acctShort), sideCap - (long ? sideLong : sideShort)));
}

export function clientBucket(ip) {
  if (!ip) return 'unknown';
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, 3).map((h) => parseInt(h || '0', 16).toString(16)).join(':') + '::/48';
}

export function takeSlot(usage, bucket, now, { perClient, windowSec, perDay }) {
  const day = Math.floor(now / 86400);
  const today = usage.day === day ? usage.today : 0;
  const clients = Object.fromEntries(
    Object.entries(usage.clients ?? {})
      .map(([k, times]) => [k, times.filter((t) => now - t < windowSec)])
      .filter(([, times]) => times.length),
  );
  if (today >= perDay) return { ok: false, reason: 'the demo wallet reached today’s limit', usage: { day, today, clients } };
  const mine = clients[bucket] ?? [];
  if (mine.length >= perClient) return { ok: false, reason: `that is ${perClient} tries this hour, come back later`, usage: { day, today, clients } };
  return { ok: true, usage: { day, today: today + 1, clients: { ...clients, [bucket]: [...mine, now] } } };
}

export function demoSize(priceMicro, marginMicro, leverage) {
  return Number((BigInt(marginMicro) * BigInt(leverage) * 1_000_000n) / BigInt(priceMicro));
}

export function parseTx(out) {
  return {
    id: Number(out.match(/\((\d+) uint64\)/)?.[1] ?? 0),
    height: Number(out.match(/HEIGHT:\s+(\d+)/)?.[1] ?? 0),
    hash: out.match(/TX HASH:\s+(\S+)/)?.[1] ?? '',
  };
}

export function adopt(open, chainIds, now) {
  return Object.fromEntries(chainIds.map((id) => [id, open[id] ?? { key: newKey(), openedAt: now }]));
}

export const expired = (open, now, ttlSec) =>
  Object.entries(open).filter(([, e]) => now - e.openedAt >= ttlSec).map(([id]) => Number(id));

export function claimer() {
  const held = new Set();
  return (key) => {
    if (held.has(key)) return null;
    held.add(key);
    return () => held.delete(key);
  };
}


export function settle({ open, pending }, statuses, now) {
  const filled = Object.entries(statuses)
    .map(([order, status]) => [order, status.match(/^filled:(\d+)$/)?.[1]])
    .filter(([, pid]) => pid);
  const gone = new Set(Object.entries(statuses).filter(([, s]) => s !== 'pending').map(([order]) => order));
  return {
    open: { ...open, ...Object.fromEntries(filled.map(([order, pid]) => [pid, { key: pending[order].key, openedAt: now }])) },
    pending: Object.fromEntries(Object.entries(pending).filter(([order]) => !gone.has(order))),
  };
}
