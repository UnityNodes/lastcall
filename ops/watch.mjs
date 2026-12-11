import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { hostname } from 'node:os';
import { ONYX_REMOTES } from '../bot/lib.mjs';
import { problemsOf, alertsToSend, sessionOpen, faucetDue, journalHits, discordBody, UGNOT } from './watchlib.mjs';

const E = process.env;
const CFG = {
  remotes: E.RPC ? E.RPC.split(',').map((r) => r.trim()).filter(Boolean) : ONYX_REMOTES,
  pkgpath: E.PKGPATH,
  site: E.SITE || 'https://lastcall.unitynodes.com',
  webhook: E.DISCORD_WEBHOOK || '',
  faucetUrl: E.FAUCET_URL || '',
  chainId: E.CHAIN_ID || 'onyx-1',
  state: (E.STATE_DIRECTORY || '/var/lib/lastcall-watch') + '/state.json',
  units: ['lastcall-keeper', 'lastcall-quoter', 'lastcall-witness', 'lastcall-try', 'caddy'],
  tickers: ['NVDA', 'AAPL', 'TSLA', 'MSFT', 'AMZN'],
  keys: {
    keeper: { addr: E.KEEPER_ADDR, floor: 20 * UGNOT, keepAbove: 120 * UGNOT },
    quoter: { addr: E.QUOTER_ADDR, floor: 20 * UGNOT, keepAbove: 120 * UGNOT },
    witness: { addr: E.WITNESS_ADDR, floor: 20 * UGNOT, keepAbove: 120 * UGNOT },
    demo: { addr: E.DEMO_ADDR, floor: 8 * UGNOT, keepAbove: 60 * UGNOT },
    deploy: { addr: E.DEPLOY_ADDR, floor: 35 * UGNOT, keepAbove: 60 * UGNOT },
  },
  repeatSec: 4 * 3600,
  onyxQuietSec: 30 * 60,
  faucetEverySec: 6 * 3600,
};

const log = (...a) => console.log(new Date().toISOString(), ...a);

let remote = CFG.remotes[0];

async function abci(path, text) {
  const body = { jsonrpc: '2.0', id: '1', method: 'abci_query', params: { path, data: Buffer.from(text).toString('base64'), height: '0', prove: false } };
  const r = await fetch(remote, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const rb = (await r.json())?.result?.response?.ResponseBase;
  if (!rb || rb.Error) throw new Error(rb?.Log || 'rpc: no response');
  return rb.Data ? Buffer.from(rb.Data, 'base64').toString('utf8') : '';
}

async function fresh(ticker) {
  try { return /\(true bool\)/.test(await abci('vm/qeval', `${CFG.pkgpath}.IsFresh("${ticker}")`)); }
  catch { return null; }
}

async function deskOpen() {
  try { return /\(true bool\)/.test(await abci('vm/qeval', `${CFG.pkgpath}.IsMarketOpen()`)); }
  catch { return null; }
}

async function usSession(nowSec) {
  try {
    const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/NVDA?interval=1d&range=1d', { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15_000) });
    return r.ok ? sessionOpen((await r.json())?.chart?.result?.[0]?.meta?.currentTradingPeriod?.regular, nowSec) : null;
  } catch { return null; }
}

async function balance(addr) {
  if (!addr) return undefined;
  try { const m = (await abci(`bank/balances/${addr}`, '')).match(/(\d+)ugnot/); return m ? Number(m[1]) : 0; }
  catch { return null; }
}

async function probe(url) {
  try {
    const r = await fetch(url.replace(/\/$/, '') + '/status', { signal: AbortSignal.timeout(15_000) });
    return r.status === 200 ? { url, ok: true } : { url, ok: false, detail: `status ${r.status}` };
  } catch (e) { return { url, ok: false, detail: e.message.slice(0, 80) }; }
}

async function rpcState() {
  const all = await Promise.all(CFG.remotes.map(probe));
  const live = all.find((p) => p.ok);
  if (live) remote = live.url;
  const down = all.filter((p) => !p.ok).map((p) => `${new URL(p.url).hostname} ${p.detail}`);
  return live ? { ok: true, down } : { ok: false, detail: down.join('; ') };
}

async function status(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(15_000) })).status; }
  catch { return null; }
}

function unitState(unit) {
  try { return execFileSync('systemctl', ['is-active', unit], { encoding: 'utf8' }).trim(); }
  catch (e) { return String(e.stdout || 'unknown').trim(); }
}

function journal(unit) {
  try { return execFileSync('journalctl', ['-u', unit, '--since', '-6min', '--no-pager', '-o', 'short'], { encoding: 'utf8', maxBuffer: 8 << 20 }); }
  catch { return ''; }
}

async function faucet(addr) {
  try {
    const r = await fetch(CFG.faucetUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: addr, chain_id: CFG.chainId }), signal: AbortSignal.timeout(20_000) });
    return `${r.status} ${(await r.text()).slice(0, 120)}`;
  } catch (e) { return `error ${e.message}`; }
}

function readState() {
  try { return JSON.parse(readFileSync(CFG.state, 'utf8')); }
  catch { return { sent: {}, gone: {}, streaks: {}, faucet: {}, onyxAt: 0 }; }
}

function writeState(s) {
  mkdirSync(CFG.state.replace(/\/[^/]+$/, ''), { recursive: true });
  writeFileSync(CFG.state + '.tmp', JSON.stringify(s));
  renameSync(CFG.state + '.tmp', CFG.state);
}

async function main() {
  if (!CFG.pkgpath) throw new Error('PKGPATH is not set');
  const nowSec = Math.floor(Date.now() / 1000);
  const prev = readState();
  const rpc = await rpcState();
  const units = Object.fromEntries(CFG.units.map((u) => [u, unitState(u)]));
  const freshNow = Object.fromEntries(await Promise.all(CFG.tickers.map(async (t) => [t, await fresh(t)])));
  const named = Object.entries(CFG.keys).filter(([, k]) => k.addr);
  const balances = Object.fromEntries(await Promise.all(named.map(async ([n, k]) => [n, await balance(k.addr)])));
  const floors = Object.fromEntries(named.map(([n, k]) => [n, k.floor]));
  const http = { [`${CFG.site}/`]: await status(`${CFG.site}/`), [`${CFG.site}/api/try`]: await status(`${CFG.site}/api/try`) };
  const hits = ['lastcall-keeper', 'lastcall-quoter', 'lastcall-witness', 'lastcall-try'].flatMap((u) => journalHits(u, journal(u)));

  const faucetTries = { ...(prev.faucet ?? {}) };
  if (CFG.faucetUrl) {
    for (const [n, k] of named) {
      if (!faucetDue({ ugnot: balances[n], keepAbove: k.keepAbove, lastTry: faucetTries[n], nowSec, everySec: CFG.faucetEverySec })) continue;
      faucetTries[n] = nowSec;
      log(`faucet ${n}: ${await faucet(k.addr)}`);
    }
  }

  const market = { session: await usSession(nowSec), open: await deskOpen() };
  const onyxRecent = nowSec - (prev.onyxAt ?? 0) < CFG.onyxQuietSec;
  const problems = problemsOf({ rpc, units, fresh: freshNow, balances, floors, http, journal: hits, market, onyxRecent });
  const onyxAt = problems.some((p) => p.key === 'rpc') ? nowSec : prev.onyxAt ?? 0;
  const { send, recovered, sent, gone, streaks } = alertsToSend({ problems, streaks: prev.streaks, sent: prev.sent, gone: prev.gone, nowSec, repeatSec: CFG.repeatSec });
  log(`rpc ${rpc.ok ? `ok via ${new URL(remote).hostname}${rpc.down.length ? ` (down: ${rpc.down.join('; ')})` : ''}` : rpc.detail} · units ${Object.values(units).join(',')} · fresh ${CFG.tickers.map((t) => `${t}:${freshNow[t]}`).join(' ')} · ${named.map(([n]) => `${n} ${balances[n] == null ? '?' : (balances[n] / UGNOT).toFixed(1)}`).join(' · ')} · session ${market.session} desk ${market.open} · problems ${problems.length} (${send.length} sent)`);
  if ((send.length || recovered.length) && CFG.webhook) {
    const r = await fetch(CFG.webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(discordBody(send, recovered, hostname())), signal: AbortSignal.timeout(15_000) }).catch((e) => ({ status: e.message }));
    log(`discord ${r.status}: ${send.length} new, ${recovered.length} recovered`);
  } else if (send.length) {
    log(`no webhook set; problems: ${send.map((p) => p.msg).join(' | ')}`);
  }
  writeState({ sent, gone, streaks, faucet: faucetTries, onyxAt });
}

main().catch((e) => { log(`watch failed: ${e.message}`); process.exit(1); });
