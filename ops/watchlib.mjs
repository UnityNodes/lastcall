export const UGNOT = 1_000_000;

export function problemsOf({ rpc = { ok: true }, units = {}, fresh = {}, balances = {}, floors = {}, http = {}, journal = [], failStreak = {} }) {
  const out = [];
  const rpcLines = journal.filter((l) => l.kind === 'rpc');
  const rpcDown = rpc.ok === false || rpcLines.length > 0;
  if (rpcDown) {
    const detail = rpc.ok === false ? rpc.detail : rpcLines[0].text;
    out.push({ key: 'rpc', msg: `Onyx RPC unreachable (${detail}): balances, prices and fills wait for it` });
  }
  for (const [unit, state] of Object.entries(units)) {
    if (state !== 'active') out.push({ key: `unit:${unit}`, msg: `${unit} is ${state}` });
  }
  for (const [ticker, ok] of Object.entries(fresh)) {
    if (ok === false && (failStreak[`fresh:${ticker}`] ?? 0) >= 2) out.push({ key: `fresh:${ticker}`, msg: `${ticker}: desk price is stale (last call passed)` });
  }
  for (const [name, ugnot] of Object.entries(balances)) {
    const floor = floors[name];
    if (ugnot == null && rpcDown) continue;
    if (ugnot == null) out.push({ key: `bal:${name}`, msg: `${name}: balance unreadable` });
    else if (floor != null && ugnot < floor) out.push({ key: `bal:${name}`, msg: `${name}: ${(ugnot / UGNOT).toFixed(2)} GNOT, below ${(floor / UGNOT).toFixed(0)}` });
  }
  for (const [url, code] of Object.entries(http)) {
    if (code !== 200) out.push({ key: `http:${url}`, msg: `${url} answered ${code ?? 'nothing'}` });
  }
  for (const line of journal.filter((l) => l.kind !== 'rpc')) out.push({ key: `log:${line.unit}:${line.kind}`, msg: `${line.unit}: ${line.text}` });
  return out;
}

export function nextStreaks(prev, fresh) {
  const next = {};
  for (const [ticker, ok] of Object.entries(fresh)) {
    const k = `fresh:${ticker}`;
    next[k] = ok === false ? (prev[k] ?? 0) + 1 : 0;
  }
  return next;
}

export function alertsToSend(problems, sent, nowSec, repeatSec) {
  const send = problems.filter((p) => !(sent[p.key] > nowSec - repeatSec));
  const open = new Set(problems.map((p) => p.key));
  const recovered = Object.keys(sent).filter((k) => !open.has(k));
  const nextSent = {};
  for (const p of problems) nextSent[p.key] = send.includes(p) ? nowSec : sent[p.key];
  return { send, recovered, sent: nextSent };
}

export function faucetDue({ ugnot, keepAbove, lastTry, nowSec, everySec }) {
  if (ugnot == null || ugnot >= keepAbove) return false;
  return !(lastTry > nowSec - everySec);
}

const RPC_FAILURE = /unable to call RPC method|unable to send request|invalid status code received|rpc: no response|aborted due to timeout/;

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
