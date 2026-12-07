import { wallet, onWallet, readPerps, orderStatus, refundReason, gnowebUrl, symbolOf, history } from './chain.js';
import { perpOutcome } from './history.js';
import { money, esc } from './format.js';

const STORE = 'lastcall.try';
const SETTLE_MS = 20_000;
const OUTCOME_TRIES = 12;
const load = () => { try { return JSON.parse(sessionStorage.getItem(STORE)); } catch { return null; } };
const keep = (v) => { try { v ? sessionStorage.setItem(STORE, JSON.stringify(v)) : sessionStorage.removeItem(STORE); } catch {} };

async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'the demo wallet is unavailable'), { status: r.status });
  return j;
}

const receipt = (t) => `block ${Number(t.height)}${t.hash ? ` · tx <span class="num" title="${esc(t.hash)}">${esc(t.hash.slice(0, 10))}…</span>` : ''} · <a href="${gnowebUrl()}" target="_blank" rel="noopener">realm</a>`;
const sideName = (s) => (s === 'long' ? 'long' : 'short');

export async function mountTry(root, getTicker) {
  let demo;
  try { demo = await api('/api/try'); } catch { return; }
  if (!(demo?.leverage > 0 && demo?.margin > 0)) return;
  let trade = load(), live = null, closed = null, busy = '', error = '';

  const view = () => {
    if (busy) return `<p class="tryline">${busy}</p>`;
    if (trade && !trade.id) {
      const side = trade.side === 'long' ? 'long' : 'short';
      return `<p class="tryhead">Demo wallet placed a ${demo.leverage}× ${side} on ${esc(symbolOf(trade.ticker))} · order #${Number(trade.order)}</p>
        <p class="tryline">It fills on the next desk price, about a minute. Nobody can trade on a price they already know.</p>
        <p class="tryline">${receipt(trade)}</p>`;
    }
    if (trade) {
      const side = trade.side === 'long' ? 'long' : 'short';
      const closing = live?.closing > 0 || trade.closeHeight;
      return `<p class="tryhead">Demo wallet holds a ${demo.leverage}× ${side} on ${esc(symbolOf(trade.ticker))} · position #${Number(trade.id)}</p>
        <p class="tryline">${live ? `entry ${money(live.entry)} · mark ${money(live.mark)} · P&amp;L <b class="${live.pnl >= 0 ? 'pos' : 'neg'}">${money(live.pnl)}</b>` : 'reading the position from the chain…'}</p>
        <p class="tryline">${receipt(trade)}</p>
        ${closing ? '<p class="tryline">Closing on the next desk price…</p>' : '<button type="button" class="trybtn" data-act="close">Close it now</button>'}
        <p class="tryline">It closes by itself after ${Math.round(trade.closesInSec / 60)} minutes.</p>`;
    }
    const pair = `<div class="trypair"><button type="button" class="trybtn" data-act="long">Try a long</button><button type="button" class="trybtn" data-act="short">Try a short</button></div>`;
    if (closed) {
      const o = closed.out;
      const outcome = o
        ? `entry ${money(o.entry)} · exit ${money(o.exit)} · result <b class="${o.result >= 0 ? 'pos' : 'neg'}">${money(o.result)}</b> after fees`
        : closed.tries < OUTCOME_TRIES ? 'reading the close from the chain…' : '';
      return `<p class="tryhead">Closed on chain · ${demo.leverage}× ${sideName(closed.side)} on ${esc(symbolOf(closed.ticker))} · position #${Number(closed.id)}</p>
        ${outcome ? `<p class="tryline">${outcome}</p>` : ''}
        ${closed.height ? `<p class="tryline">${receipt(closed)}</p>` : ''}
        ${pair}`;
    }
    return `<p class="tryhead">No wallet? Make one real trade</p>
      <p class="tryline">A demo wallet puts up ${money(demo.margin / 1e6)} test margin at ${demo.leverage}× on the market above. Onyx testnet, no sign-up.</p>
      ${pair}`;
  };

  const render = () => {
    root.hidden = Boolean(wallet.address);
    root.innerHTML = view() + (error ? `<p class="tryline neg">${esc(error)}</p>` : '');
  };

  const settle = async () => {
    const events = await history(demo.address, 20);
    const out = perpOutcome(events, closed.id);
    const at = events.find((e) => e.type === 'PerpClose' && Number(e.id) === closed.id);
    closed = { ...closed, tries: closed.tries + 1, out, height: closed.height ?? at?.height };
    render();
  };

  const refresh = async () => {
    if (!trade && closed && !closed.out && closed.tries < OUTCOME_TRIES && !busy) { await settle().catch(() => { closed = { ...closed, tries: closed.tries + 1 }; }); return; }
    if (!trade || busy) return;
    if (!trade.id) {
      const status = await orderStatus(trade.order);
      const pid = status.match(/^filled:(\d+)$/)?.[1];
      if (pid) { trade = { ...trade, id: Number(pid), seenAt: Date.now() }; keep(trade); }
      else if (status.startsWith('refunded')) { error = `The order was refunded, nothing was spent: ${refundReason(status) || 'it was cancelled'}.`; trade = null; keep(null); }
      else if (status === 'unknown' && Date.now() - (trade.seenAt ?? 0) > SETTLE_MS) { trade = null; keep(null); }
      render();
      if (!trade?.id) return;
    }
    const list = await readPerps(demo.address);
    const mine = list.find((p) => p.id === trade.id);
    if (mine) live = mine;
    else if (live || Date.now() - (trade.seenAt ?? 0) > SETTLE_MS) {
      closed = { id: trade.id, side: trade.side, ticker: trade.ticker, height: trade.closeHeight, hash: trade.closeHash, tries: 0, out: null };
      trade = null; live = null; keep(null);
    }
    render();
  };

  const run = async (label, job) => {
    busy = label; error = ''; render();
    try { await job(); } catch (e) {
      error = e.message;
      if (e.status === 404) { trade = null; live = null; keep(null); }
    }
    busy = ''; render(); refresh().catch(() => {});
  };

  root.onclick = (ev) => {
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (!act || busy) return;
    if (act === 'close') {
      run('Asking Onyx to close…', async () => { const r = await api('/api/try/close', { id: trade.id, key: trade.key }); trade = { ...trade, closeHeight: r.height, closeHash: r.hash }; keep(trade); });
    } else {
      run('Sending the order to Onyx, a few seconds…', async () => { trade = { ...await api('/api/try', { ticker: getTicker(), side: act }), seenAt: Date.now() }; closed = null; live = null; keep(trade); });
    }
  };

  onWallet(render);
  render();
  refresh().catch(() => {});
  setInterval(() => refresh().catch(() => {}), 5000);
  if (location.hash === '#try') root.scrollIntoView({ block: 'center' });
}
