export function loadEnv(text) {
  return Object.fromEntries(
    text.split(/\r?\n/)
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
  );
}

export const qevalString = (raw) => (raw || '').match(/\("([\s\S]*)" string\)/)?.[1] ?? '';

export const parseRows = (s) => (s ? s.split(';').map((line) => line.split(',')) : []);

export const idsOf = (rows) => rows.map((r) => r[0]).filter(Boolean);

export const oldestFirst = (rows) => idsOf(rows).sort((a, b) => Number(a) - Number(b));

export const largestFirst = (rows) =>
  rows.filter((r) => r[0]).sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0) || Number(a[0]) - Number(b[0])).map((r) => r[0]);

export const nextSlot = (nowMs, everySec) => (Math.floor(nowMs / 1000 / everySec) + 1) * everySec * 1000;

export const nextQuoteAt = (nowMs, deskStampSec, everySec, { gridSec = everySec, withinSec = Infinity, staleSec = everySec } = {}) => {
  const tick = nextSlot(nowMs, gridSec);
  if (!deskStampSec || nowMs / 1000 - deskStampSec >= Math.max(everySec, staleSec)) return Math.max(nextSlot(nowMs, everySec), tick);
  const slot = nextSlot(Math.max(nowMs, (deskStampSec + everySec / 2) * 1000), everySec);
  const bound = Math.floor((deskStampSec + withinSec) / gridSec) * gridSec * 1000;
  return Math.max(Math.min(slot, bound), tick);
};

export const observationMark = (markMs, nowMs) => Math.floor(Math.min(markMs ?? nowMs, nowMs) / 1000);

export const observedAtOf = (raw) => Number([...(raw || '').matchAll(/\((\d+) int64\)/g)][1]?.[1] ?? 0);

export const qevalInt = (raw) => Number((raw || '').match(/\((\d+) int(?:64)?\)/)?.[1] ?? 0);

export const pageOffsets = (count, size) => Array.from({ length: Math.ceil(count / size) }, (_, i) => i * size);

export const quoteBatch = (prices) =>
  Object.entries(prices).filter(([, v]) => v > 0).map(([t, v]) => `${t}:${v}`).join(',');

// The second source only confirms the first: a quote the two disagree on by
// more than the tolerance is not pushed, and the realm's copy ages out.
export function checkedPrice(primary, second, tolerance) {
  if (primary > 0 && second > 0) return Math.abs(primary - second) / second <= tolerance ? primary : null;
  if (primary > 0) return primary;
  return second > 0 ? second : null;
}

export const parseDollars = (text) => {
  const n = Number(String(text ?? '').replace(/[$,\s]/g, ''));
  return n > 0 ? n : null;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function closeOnDay(lastTrade, rows) {
  const m = String(lastTrade ?? '').match(/^([a-z]{3})[a-z]* (\d{1,2}), (\d{4})/i);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!m || !row) return null;
  const month = MONTHS.findIndex((name) => name.toLowerCase() === m[1].toLowerCase());
  if (month < 0) return null;
  const day = `${String(month + 1).padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}`;
  return row.date === day ? parseDollars(row.close) : null;
}

export function nasdaqCloseDay(data) {
  const closed = String(data?.secondaryData?.lastTradeTimestamp ?? '').match(/^Closed at (.+)$/i);
  return closed ? closed[1] : data?.primaryData?.lastTradeTimestamp || null;
}

export function regularSession(period, nasdaqStatus, nowSec) {
  if (period?.start > 0 && period?.end > period.start) return nowSec >= period.start && nowSec < period.end;
  if (nasdaqStatus) return nasdaqStatus === 'Open';
  return null;
}

export const wakeForSession = (period, nowSec, wokeFor) =>
  period?.start > 0 && period.start !== wokeFor && regularSession(period, null, nowSec) === true;

export const openVoteOwed = (period, nowSec, lastVote) =>
  lastVote !== true && regularSession(period, null, nowSec) === true;

export const GAS_FEE_MARGIN = 1.2;

export const gasPriceOf = (raw) => {
  try {
    const j = JSON.parse(raw);
    const gas = Number(j.gas), ugnot = Number(String(j.price).match(/^(\d+)ugnot$/)?.[1]);
    return gas > 0 && ugnot > 0 ? { gas, ugnot } : null;
  } catch { return null; }
};

export const gasFeeFor = (gasWanted, price = { gas: 1000, ugnot: 1 }) =>
  `${Math.ceil((gasWanted / price.gas) * price.ugnot * GAS_FEE_MARGIN)}ugnot`;

export const soloPriceOk = (price, deskPrice, maxMove) =>
  !(deskPrice > 0) || Math.abs(price - deskPrice) / deskPrice <= maxMove;

export function spendEarly(times, nowSec, perHour) {
  const recent = times.filter((t) => nowSec - t < 3600);
  return recent.length < perHour ? { ok: true, times: [...recent, nowSec] } : { ok: false, times: recent };
}

export const parseUgnot = (raw) => Number((raw || '').match(/(\d+)ugnot/)?.[1] ?? 0);

export const shouldTopUp = ({ balance, floor, now, lastTry, everySec }) =>
  balance < floor && now - lastTry >= everySec;

// Anyone can create orders that look ready and always abort, so execution is
// bounded per cycle: untried ids go first, failed ones wait longer each time.
export const planAttempts = (ids, failures, label, now, max) =>
  ids
    .map((id) => ({ id, seen: failures[`${label}:${id}`] }))
    .filter(({ seen }) => !(seen?.nextAt > now))
    .sort((a, b) => (a.seen?.n ?? 0) - (b.seen?.n ?? 0))
    .slice(0, max)
    .map(({ id }) => id);

export const batchesOf = (ids, size) =>
  Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size));

export const batchGas = (n, base, perItem) => base + n * perItem;

export function noteResult(failures, key, ok, now) {
  const { [key]: previous, ...rest } = failures;
  if (ok) return rest;
  const n = (previous?.n ?? 0) + 1;
  return { ...rest, [key]: { n, nextAt: now + Math.min(3600, 120 * 2 ** (n - 1)) } };
}

export function dropGone(failures, label, ids) {
  const live = new Set(ids.map((id) => `${label}:${id}`));
  return Object.fromEntries(Object.entries(failures).filter(([key]) => !key.startsWith(`${label}:`) || live.has(key)));
}

export const REQUEST_EVENTS = ['OrderPlace', 'CloseRequest'];

export function requestQuery() {
  const types = REQUEST_EVENTS.map((t) => `{ type: { eq: "${t}" } }`).join(', ');
  return `query($desk: String!) { getTransactions(where: { success: { eq: true }, response: { events: { GnoEvent: { pkg_path: { eq: $desk }, _or: [${types}] } } } }, order: { heightAndIndex: DESC }, limit: 1) { block_height } }`;
}

export function latestHeightOf(reply) {
  if (reply?.errors?.length) throw new Error(`indexer: ${reply.errors[0].message}`);
  const h = reply?.data?.getTransactions?.[0]?.block_height;
  return Number.isSafeInteger(h) ? h : 0;
}

export const ONYX_REMOTES = ['https://rpc.onyx.testnets.gno.land:443', 'https://onyx.rpc.onbloc.xyz:443', 'https://gno-onyx-rpc.bonynode.online:443'];

export function remotesOf(env) {
  const listed = env.REMOTES ? env.REMOTES.split(',') : [env.REMOTE, ...ONYX_REMOTES];
  return [...new Set(listed.map((r) => (r || '').trim()).filter(Boolean))];
}

const RPC_FAILURE = /unable to call RPC method|unable to send request|invalid status code received|rpc: no response|aborted due to timeout|context deadline exceeded|fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|is not valid JSON|could not fetch consensus/;
export const isRpcFailure = (message) => RPC_FAILURE.test(String(message));

export function remoteOrder(count, current, switchedAt, nowMs, preferBackMs) {
  const start = current !== 0 && nowMs - switchedAt >= preferBackMs ? 0 : current;
  return Array.from({ length: count }, (_, i) => (start + i) % count);
}
