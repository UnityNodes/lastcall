export const UGNOT = 1_000_000;
export const CLEAR_AFTER = 2;
export const ONYX_ALERT_AFTER = 24;
const AFTER = { market: 2, rpc: ONYX_ALERT_AFTER, unit: 2, fresh: 2, unreadable: 3, low: 1, http: 2, log: 3 };

export function problemsOf({ rpc = { ok: true }, units = {}, fresh = {}, balances = {}, floors = {}, http = {}, journal = [], market = {}, onyxRecent = false }) {
  const out = [];
  const rpcLines = journal.filter((l) => l.kind === 'rpc');
  const rpcDown = rpc.ok === false || rpcLines.length > 0;
  if (rpcDown) {
    const detail = rpc.ok === false ? rpc.detail : rpcLines[0].text;
    out.push({ key: 'rpc', after: AFTER.rpc, msg: `Onyx RPC has been down or the chain behind for hours (${detail}): balances, prices and fills wait for it` });
  }
  const blameOnyx = rpcDown || onyxRecent;
  if (!blameOnyx && market.session != null && market.open != null && market.session !== market.open) {
    out.push({ key: 'market', after: AFTER.market, msg: market.session ? 'the US session is open but the desk market is still closed: the open votes did not land' : 'the US session is closed but the desk market is still open: the close votes did not land' });
  }
  for (const [unit, state] of Object.entries(units)) {
    if (state !== 'active') out.push({ key: `unit:${unit}`, after: AFTER.unit, msg: `${unit} is ${state}` });
  }
  for (const [ticker, ok] of Object.entries(fresh)) {
    if (ok === false && !blameOnyx) out.push({ key: `fresh:${ticker}`, after: AFTER.fresh, msg: `${ticker}: desk price is stale (last call passed)` });
  }
  for (const [name, ugnot] of Object.entries(balances)) {
    const floor = floors[name];
    if (ugnot == null && blameOnyx) continue;
    if (ugnot == null) out.push({ key: `bal:${name}`, after: AFTER.unreadable, msg: `${name}: balance unreadable` });
    else if (floor != null && ugnot < floor) out.push({ key: `bal:${name}`, after: AFTER.low, msg: `${name}: ${(ugnot / UGNOT).toFixed(2)} GNOT, below ${(floor / UGNOT).toFixed(0)}` });
  }
  for (const [url, code] of Object.entries(http)) {
    if (code !== 200) out.push({ key: `http:${url}`, after: AFTER.http, msg: `${url} answered ${code ?? 'nothing'}` });
  }
  for (const line of journal.filter((l) => l.kind !== 'rpc' && !(blameOnyx && l.kind === 'setprices'))) out.push({ key: `log:${line.unit}:${line.kind}`, after: AFTER.log, msg: `${line.unit}: ${line.text}` });
  return out;
}

export function sessionOpen(period, nowSec) {
  if (!(period?.start > 0 && period?.end > period.start)) return null;
  return nowSec >= period.start && nowSec < period.end;
}

export function alertsToSend({ problems, streaks = {}, sent = {}, gone = {}, nowSec, repeatSec, clearAfter = CLEAR_AFTER }) {
  const nextStreaks = Object.fromEntries(problems.map((p) => [p.key, (streaks[p.key] ?? 0) + 1]));
  const open = new Set(problems.map((p) => p.key));
  const send = problems.filter((p) => nextStreaks[p.key] >= (p.after ?? 1) && !(sent[p.key] > nowSec - repeatSec));
  const nextSent = {};
  const nextGone = {};
  const recovered = [];
  for (const p of problems) {
    if (send.includes(p)) nextSent[p.key] = nowSec;
    else if (p.key in sent) nextSent[p.key] = sent[p.key];
  }
  for (const k of Object.keys(sent).filter((key) => !open.has(key))) {
    const g = (gone[k] ?? 0) + 1;
    if (g >= clearAfter) recovered.push(k);
    else { nextSent[k] = sent[k]; nextGone[k] = g; }
  }
  return { send, recovered, sent: nextSent, gone: nextGone, streaks: nextStreaks };
}

export function faucetDue({ ugnot, keepAbove, lastTry, nowSec, everySec }) {
  if (ugnot == null || ugnot >= keepAbove) return false;
  return !(lastTry > nowSec - everySec);
}

const RPC_FAILURE = /unable to call RPC method|unable to send request|invalid status code received|rpc: no response|aborted due to timeout|observation is in the future|already exists in cache/;

const JOURNAL_PATTERNS = [
  { kind: 'rpc', re: /SetPrices failed \(try 3\/3\)/, also: RPC_FAILURE },
  { kind: 'setprices', re: /SetPrices failed \(try 3\/3\)/, not: RPC_FAILURE },
  { kind: 'faucet', re: /faucet [45]\d\d/ },
];

export function journalHits(unit, text) {
  const hits = [];
  for (const { kind, re, also, not } of JOURNAL_PATTERNS) {
    const line = String(text).split('\n').find((l) => re.test(l) && (!also || also.test(l)) && !(not && not.test(l)));
    if (line) hits.push({ unit, kind, text: line.replace(/^.*?node\[\d+\]:\s*/, '').slice(0, 180) });
  }
  return hits;
}

export function discordBody(send, recovered, host) {
  const lines = [
    ...send.map((p) => `🔴 ${p.msg}`),
    ...recovered.map((k) => `🟢 recovered: ${k}`),
  ];
  return { username: 'LastCall watch', content: `**${host}**\n${lines.join('\n')}`.slice(0, 1900) };
}
