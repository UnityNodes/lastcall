// Perp terminal on the Gno desk: open long/short stock perps with isolated tUSD
// margin. The desk is the counterparty, mark = reference price, no funding (there
// is no perp-vs-spot basis to correct when mark = oracle). Every read/write is a
// real on-chain call through chain.js. Spot lives on /spot.
import {
  MARKETS, markets, balanceUSD, reserveUSD, freeReserveUSD, readPerps, readOrders, knownTicker, openPerp, closePerp, closePerpPart, oi, accountOI, closedCaps, marketOpen,
  placeLimit, cancelOrder, setStops, addMargin, PERP, BAND, MAX_WAITING,
  wallet, onWallet, gnowebUrl, niceError,
} from './lib/chain.js';
import { runLastCall, lastCallPassed } from './lib/lastcall.js';
import { mountTry } from './lib/trydesk.js';
import { mountHeader, toast, openConnect } from './lib/header.js';
import { esc, floorQty, parseNum, exactPrice } from './lib/format.js';
import { mountChart } from './lib/deskchart.js';
import { watchRefunds } from './lib/settle.js';

mountHeader('Perps');
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const qs = new URLSearchParams(location.search);

const MIN = 0.001;
const MAXQ = 10000;

const st = {
  mkts: [],
  tk: knownTicker(location.pathname.split('/')[2] || qs.get('m')),
  side: qs.get('side') === 'short' ? 'short' : 'long',
  size: 1,
  unit: 'shares',   // 'shares' | 'usd' — how the Size field is entered
  lev: 2,
  cash: null,
  reserve: null,
  perps: [],
  chg: {},      // 24h % by ticker, from daily candles
  oi: { long: 0, short: 0, cap: 0, maxLev: 10 },
  acct: null,
  caps: null,
  open: true,
  otype: 'market',   // 'market' | 'limit'
  limitPrice: 0,
  orders: [],        // pending perp orders: market ones wait for the next price, limits for theirs
  busy: false,
};
const mk = () => st.mkts.find((m) => m.ticker === st.tk) || { ticker: st.tk, name: st.tk, symbol: 's' + st.tk, ref: null };
const sym = () => mk().symbol;
const isLong = () => st.side === 'long';
const money = (x) => (x == null || isNaN(x) ? '—' : '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const signedMoney = (x) => (x == null || isNaN(x) ? '—' : (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const shr = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 3 }));
const pct = (x) => (x == null || isNaN(x) ? '—' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2) + '%');
const refNow = () => mk().ref;
const atTopLeverage = (market) => market && st.lev >= st.oi.maxLev;
const topNote = (lim) => {
  if (st.lev < st.oi.maxLev) return '';
  if (isLong()) return lim
    ? 'At the top leverage, leverage counts the entry after price impact, so a long limit opens a little smaller to fit the margin, and the unused fee comes back. '
    : `At the top leverage the margin covers a fill up to ${BAND * 100}% higher, price impact included; if the entry ends up higher still, the long opens a little smaller and the unused fee comes back. `;
  return lim
    ? 'At the top leverage, a short that fills above its limit opens a little smaller to fit the margin, and the unused fee comes back. '
    : `At the top leverage the margin covers a fill up to ${BAND * 100}% higher; if the price rises further before the fill, the short opens a little smaller and the unused fee comes back. `;
};
const acctRoom = () => (st.acct?.cap ? Math.max(0, st.acct.cap - (isLong() ? st.acct.long : st.acct.short)) : null);
const closedRoom = () => {
  if (!st.caps?.closed) return null;
  const k = isLong() ? 'long' : 'short';
  const side = Math.max(0, st.caps.side.cap - st.caps.side[k]);
  return wallet.address ? Math.min(side, Math.max(0, st.caps.acct.cap - st.caps.acct[k])) : side;
};
const sideRoom = () => { const side = Math.max(0, (st.oi.cap || 0) - (isLong() ? st.oi.long : st.oi.short)); const room = [side, acctRoom(), closedRoom()].filter((x) => x != null); return Math.min(...room); };
const marginOf = (notional, market) => (notional / st.lev) * (atTopLeverage(market) ? 1 + BAND : 1);
const refunds = watchRefunds((o, why) => toast(`Order #${o.id} for ${shr(o.shares)} ${o.symbol} was refunded: ${why}`, 'err'));
// String shown in the Size field for the current unit: shares verbatim, or shares×mark as tUSD notional.
const fieldStr = () => { if (st.unit === 'usd') { const r = refNow(); return r ? (st.size * r).toFixed(2) : ''; } return String(st.size); };

const chart = mountChart();

/* ---------------- data ---------------- */
async function loadMarkets() {
  st.mkts = await markets();
  if (!st.mkts.some((m) => m.ticker === st.tk)) st.tk = st.mkts[0]?.ticker || 'NVDA';
  renderBar(); renderTicket();
}
async function loadAccount() {
  if (!wallet.address) { st.cash = null; st.perps = []; st.orders = []; st.acct = null; st.waiting = 0; }
  else {
    const addr = wallet.address;
    const [cash, pps, ords, acct] = await Promise.all([balanceUSD(addr), readPerps(addr), readOrders(addr), accountOI(st.tk, addr).catch(() => st.acct)]);
    st.cash = cash; st.acct = acct; st.perps = pps; st.waiting = ords.length; st.orders = ords.filter((o) => o.kind === 'market' || o.kind === 'limit');
    refunds(addr, st.orders);
  }
  renderBar(); renderPositions(); renderTicket();
}
async function agreesToPayout(profit) {
  if (profit <= 0) return true;
  const free = await freeReserveUSD();
  if (free == null || profit <= free) return true;
  return confirm(`The desk reserve can pay only ${money(free)} of your ${money(profit)} profit right now. Your close waits until it can pay in full, and lapses after 15 minutes if it cannot. Request it anyway?`);
}
async function loadReserve() { st.reserve = await reserveUSD().catch(() => null); renderBar(); }
async function loadMarket() { st.open = await marketOpen().catch(() => st.open); await loadOI(); }
// 24h change from the daily candle series (last two closes), per ticker
async function loadChg() {
  try {
    const r = await fetch('/candles.json', { cache: 'no-store' });
    if (!r.ok) return;
    const cj = await r.json();
    for (const m of MARKETS) {
      const d = cj.candles?.[m.ticker]?.d;
      if (d && d.length >= 2) { const a = d[d.length - 2][4], b = d[d.length - 1][4]; st.chg[m.ticker] = ((b - a) / a) * 100; }
    }
  } catch {}
  renderBar();
}
// per-market open interest + caps + per-asset max leverage
async function loadOI() {
  st.oi = await oi(st.tk).catch(() => st.oi);
  st.acct = wallet.address ? await accountOI(st.tk, wallet.address).catch(() => st.acct) : null;
  st.caps = await closedCaps(st.tk, wallet.address).catch(() => st.caps);
  const lev = document.getElementById('lev');
  if (lev) { lev.max = String(st.oi.maxLev); if (st.lev > st.oi.maxLev) st.lev = st.oi.maxLev; }
  renderBar(); renderTicket();
}

/* ---------------- stats bar ---------------- */
function renderBar() {
  const m = mk();
  $('#symTxt').textContent = sym();
  $('#mMark').textContent = money(m.ref);
  const c = st.chg[st.tk];
  const chg = $('#mChg'); chg.textContent = pct(c); chg.className = 'v ' + (c == null ? '' : c >= 0 ? 'pos' : 'neg');
  $('#mOI').textContent = `${money(st.oi.long)} / ${money(st.oi.short)}`;
  $('#mLev').textContent = st.oi.maxLev + '×';
  $('#mLiq').textContent = money(st.reserve);
  $('#mcash').textContent = wallet.address ? money(st.cash) : '—';
  const msEl = $('#mState'); if (msEl) msEl.innerHTML = st.open ? '<b class="pos">Open</b>' : '<b class="neg">Closed</b>';
  $('#tname').textContent = `${m.name} · ${sym()}`;
  $('#tmark').textContent = money(m.ref);
  $('#sizeU').textContent = st.unit === 'usd' ? 'tUSD' : sym();
  $('#uShares').textContent = sym();
  const toSpot = $('#toSpot'); if (toSpot) toSpot.href = `/spot/${st.tk}`;
  document.title = `${sym()} perp — LastCall`;
  renderInfo();
  chart.setMarket(st.tk, sym());
}

/* ---------------- positions ---------------- */
function renderPositions() {
  const pane = $('#bpane');
  if (pane.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  if (!wallet.address) { pane.innerHTML = '<div class="posempty">Connect your wallet to see positions</div>'; return; }
  let html = '';
  if (!st.perps.length) {
    html += '<div class="posempty">No open positions — go long or short to open one</div>';
  } else {
    html += `<table class="ptab" id="ptab"><thead><tr>
      <th>Market</th><th>Side</th><th class="num">Size</th><th class="num">Entry</th><th class="num">Mark</th>
      <th class="num">Liq.</th><th class="num">Margin</th><th class="num" title="What closing now would pay, minus your margin: after the 0.10% close fee and the borrow fee">uPnL net</th><th>SL / TP</th><th></th></tr></thead><tbody>${
      st.perps.map((p) => {
        const atRisk = p.isLong ? p.mark <= p.liq : p.mark >= p.liq;
        const roi = p.margin ? (p.net / p.margin) * 100 : null;
        const lev = p.margin ? (p.shares * p.mark) / p.margin : 0;
        const cut = lev > PERP.closedLeverage + 1e-9 ? ` <span class="chip warn" title="At the close this position is cut to ${PERP.closedLeverage}× unless you add margin">${lev.toFixed(1)}×</span>` : '';
        const actions = p.closing > 0
          ? `<span class="chip">Closing ${shr(p.closing)} on the next price</span>`
          : p.waitsOpen
          ? `<button class="sbtn mini" data-margin="${p.id}" title="Add margin">+ Margin</button><span class="chip warn" title="It was open at the US close, so it cannot leave on the close everyone knows">Closes after the US open</span>`
          : `<button class="sbtn mini" data-margin="${p.id}" title="Add margin">+ Margin</button><button class="sbtn mini" data-part="${p.id}" data-f="0.25">25%</button><button class="sbtn mini" data-part="${p.id}" data-f="0.5">50%</button><button class="sbtn" data-close="${p.id}">Close</button>`;
        return `<tr><td><b>${esc(p.symbol)}</b></td>
          <td><span class="chip ${p.isLong ? 'open' : 'warn'}">${p.isLong ? 'Long' : 'Short'}</span></td>
          <td class="num">${shr(p.shares)}</td><td class="num">${money(p.entry)}</td><td class="num">${money(p.mark)}</td>
          <td class="num ${atRisk ? 'neg' : ''}">${money(p.liq)}</td><td class="num">${money(p.margin)}${cut}</td>
          <td class="num ${p.net >= 0 ? 'pos' : 'neg'}" title="Before fees ${signedMoney(p.pnl)}">${signedMoney(p.net)} <span class="faint">${pct(roi)}</span></td>
          <td>${stopsCell(p)}</td>
          <td><div class="pclose">${actions}</div></td></tr>`;
      }).join('')
    }</tbody></table>`;
  }
  if (st.orders.length) {
    html += `<div class="ordhd">Open orders</div><table class="ptab"><thead><tr>
        <th>Market</th><th>Side</th><th class="num">Size</th><th class="num">Price</th><th class="num">Mark</th><th class="num">Margin</th><th></th></tr></thead><tbody>${
      st.orders.map((o) => `<tr><td><b>${esc(o.symbol)}</b></td>
        <td><span class="chip ${o.isLong ? 'open' : 'warn'}">${o.isLong ? 'Long' : 'Short'}</span></td>
        <td class="num">${shr(o.shares)}</td><td class="num">${o.kind === 'limit' ? money(o.limit) : `next, ${o.isLong ? '≤' : '≥'} ${money(o.limit)}`}</td><td class="num">${money(o.mark)}</td><td class="num">${money(o.margin)}</td>
        <td>${o.kind === 'limit' ? `<button class="sbtn" data-cancel="${o.id}">Cancel</button>` : '<span class="chip">Filling</span>'}</td></tr>`).join('')
    }</tbody></table>`;
  }
  pane.innerHTML = html;
  pane.querySelectorAll('[data-close]').forEach((b) => (b.onclick = async () => {
    const pos = st.perps.find((x) => x.id === +b.dataset.close); if (!pos) return;
    b.disabled = true; b.textContent = 'Closing…';
    if (!await agreesToPayout(pos.pnl)) { b.disabled = false; b.textContent = 'Close'; return; }
    try { await closePerp(+b.dataset.close); toast('Close requested: it settles on the next price', 'ok', gnowebUrl()); await Promise.all([loadAccount(), loadReserve()]); }
    catch (e) { toast(niceError(e), 'err'); b.disabled = false; b.textContent = 'Close'; }
  }));
  pane.querySelectorAll('[data-part]').forEach((b) => (b.onclick = async () => {
    const id = +b.dataset.part, f = +b.dataset.f;
    const pos = st.perps.find((x) => x.id === id); if (!pos) return;
    let sz = Math.min(pos.shares, Math.max(MIN, floorQty(pos.shares * f)));
    if (pos.shares - sz < MIN - 1e-9) sz = pos.shares;
    b.disabled = true; const lbl = b.textContent; b.textContent = '…';
    if (!await agreesToPayout(pos.pnl * (sz / pos.shares))) { b.disabled = false; b.textContent = lbl; return; }
    try { await (sz >= pos.shares ? closePerp(id) : closePerpPart(id, sz)); toast(`Closing ${Math.round(f * 100)}% of #${id} on the next price`, 'ok', gnowebUrl()); await Promise.all([loadAccount(), loadReserve()]); }
    catch (e) { toast(niceError(e), 'err'); b.disabled = false; b.textContent = lbl; }
  }));
  pane.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = async () => {
    b.disabled = true; b.textContent = 'Cancelling…';
    try { await cancelOrder(+b.dataset.cancel); toast('Order cancelled', 'ok', gnowebUrl()); await Promise.all([loadAccount(), loadReserve()]); }
    catch (e) { toast(niceError(e), 'err'); b.disabled = false; b.textContent = 'Cancel'; }
  }));
  pane.querySelectorAll('[data-margin]').forEach((b) => (b.onclick = async () => {
    const id = +b.dataset.margin;
    const pos = st.perps.find((x) => x.id === id); if (!pos) return;
    const need = Math.max(0, Math.ceil(((pos.shares * pos.mark * (1 + BAND)) / PERP.closedLeverage - pos.margin) * 100) / 100);
    const raw = prompt(`Add tUSD margin to #${id}. ${need > 0 ? `${money(need)} keeps it at ${PERP.closedLeverage}× through the close.` : ''}`, need > 0 ? need.toFixed(2) : '');
    const usd = parseNum(raw);
    if (!(usd > 0)) return;
    b.disabled = true;
    try { await addMargin(id, usd); toast(`Added ${money(usd)} margin to #${id}`, 'ok', gnowebUrl()); await loadAccount(); }
    catch (e) { toast(niceError(e), 'err'); b.disabled = false; }
  }));
  pane.querySelectorAll('[data-setstops]').forEach((b) => (b.onclick = async () => {
    const id = +b.dataset.setstops;
    const read = (k) => { const raw = pane.querySelector(`[data-${k}="${id}"]`).value.trim(); return raw === '' ? 0 : parseNum(raw); };
    const sl = read('sl'), tp = read('tp');
    if (isNaN(sl) || isNaN(tp)) { toast('Type a price, or leave the field empty to clear that stop', 'err'); return; }
    const lbl = b.textContent; b.disabled = true; b.textContent = '…';
    try { await setStops(id, sl, tp); toast(sl || tp ? 'Stops set' : 'Stops cleared', 'ok', gnowebUrl()); await loadAccount(); }
    catch (e) { toast(niceError(e), 'err'); b.disabled = false; b.textContent = lbl; }
  }));
  drawPosLines();
}

// Overlay the current market's open position (entry + liquidation), pending limit
// orders, and draggable stop-loss / take-profit lines onto the shared chart.
// Recomputed whenever positions or the market change.
const cvar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const round2 = (x) => Math.round(x * 100) / 100;
const posOfMarket = () => st.perps.find((p) => p.ticker === st.tk) || null;

function drawPosLines() {
  const lines = [];
  for (const p of st.perps) {
    if (p.ticker !== st.tk) continue;
    lines.push({ price: p.entry, color: cvar('--ink-2'), style: 0, title: `Entry · ${p.isLong ? 'Long' : 'Short'}` });
    if (p.liq > 0) lines.push({ price: p.liq, color: cvar('--neg'), style: 2, title: 'Liquidation' });
  }
  for (const o of st.orders) {
    if (o.ticker !== st.tk || o.kind !== 'limit') continue;
    lines.push({ price: o.limit, color: cvar('--ink-3'), style: 1, title: `Limit · ${o.isLong ? 'Long' : 'Short'}` });
  }
  chart.setLines(lines);
  // draggable SL/TP handles for the current market's open position
  const p = posOfMarket();
  const d = [];
  if (p) {
    if (p.stopLoss > 0) d.push({ id: `sl:${p.id}`, price: p.stopLoss, color: cvar('--neg'), label: 'SL' });
    if (p.takeProfit > 0) d.push({ id: `tp:${p.id}`, price: p.takeProfit, color: cvar('--pos'), label: 'TP' });
  }
  chart.setDraggable(d, onStopDrag);
}

// Commit a dragged stop-loss / take-profit, clamped to the valid side of the mark so
// the on-chain SetStops never rejects it.
async function onStopDrag(itemId, price) {
  const [leg, idStr] = itemId.split(':');
  const id = Number(idStr);
  const p = st.perps.find((x) => x.id === id);
  if (!p) return;
  const mark = mk().ref || p.mark, eps = mark * 0.001;
  let sl = p.stopLoss, tp = p.takeProfit;
  if (leg === 'sl') sl = p.isLong ? Math.min(price, mark - eps) : Math.max(price, mark + eps);
  else tp = p.isLong ? Math.max(price, mark + eps) : Math.min(price, mark - eps);
  try { await setStops(id, round2(sl), round2(tp)); toast('Stops updated', 'ok', gnowebUrl()); await loadAccount(); }
  catch (e) { toast(niceError(e), 'err'); await loadAccount(); }
}

// Inline stop-loss / take-profit editor for one position (USD/share; blank clears a leg).
function stopsCell(p) {
  const sl = p.stopLoss > 0 ? exactPrice(p.stopLoss) : '';
  const tp = p.takeProfit > 0 ? exactPrice(p.takeProfit) : '';
  return `<div class="stopsc">
    <input class="sin neg" data-sl="${p.id}" value="${sl}" placeholder="SL" inputmode="decimal" aria-label="Stop-loss price">
    <input class="sin pos" data-tp="${p.id}" value="${tp}" placeholder="TP" inputmode="decimal" aria-label="Take-profit price">
    <button class="sbtn mini" data-setstops="${p.id}">Set</button>
  </div>`;
}

/* ---------------- market picker ---------------- */
function renderMList() {
  $('#mlist').innerHTML = '<div class="mh"><span>Market</span><span>Mark</span><span>24h</span></div>' + st.mkts.map((m) => {
    const c = st.chg[m.ticker];
    return `<button role="option" data-tk="${m.ticker}" class="${m.ticker === st.tk ? 'on' : ''}"><span><b>${esc(m.symbol)}</b><small>${esc(m.name)} · perp</small></span><span class="num">${money(m.ref)}</span><span class="num ${c == null ? '' : c >= 0 ? 'pos' : 'neg'}">${pct(c)}</span></button>`;
  }).join('');
  $$('#mlist button').forEach((b) => (b.onclick = () => { closeMList(); setMarket(b.dataset.tk); }));
}
function openMList() { const r = $('#symBtn').getBoundingClientRect(), l = $('#mlist'); l.style.left = Math.max(12, r.left) + 'px'; l.style.top = r.bottom + 6 + 'px'; renderMList(); l.hidden = false; $('#symBtn').setAttribute('aria-expanded', 'true'); }
function closeMList() { $('#mlist').hidden = true; $('#symBtn').setAttribute('aria-expanded', 'false'); }
$('#symBtn').onclick = (e) => { e.stopPropagation(); $('#mlist').hidden ? openMList() : closeMList(); };
document.addEventListener('click', (e) => { if (!e.target.closest('#mlist')) closeMList(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMList(); });
function setMarket(tk) {
  if (tk === st.tk) return;
  st.tk = tk;
  history.replaceState(null, '', `/perps/${tk}${location.hash}`);
  renderBar(); renderTicket(); loadOI(); drawPosLines();
}

/* ---------------- ticket ---------------- */
$$('#ls button').forEach((b) => (b.onclick = () => { st.side = b.dataset.s; renderTicket(); }));
$('#lev').oninput = (e) => { st.lev = +e.target.value; renderTicket(); };
$$('#levpset button').forEach((b) => (b.onclick = () => { st.lev = +b.dataset.l; $('#lev').value = st.lev; renderTicket(); }));
$$('#otabs button').forEach((b) => (b.onclick = () => {
  st.otype = b.dataset.o;
  $$('#otabs button').forEach((x) => x.classList.toggle('on', x.dataset.o === st.otype));
  renderTicket();
}));
$('#fLimit').oninput = (e) => { const v = parseNum(e.target.value); st.limitPrice = isNaN(v) || v <= 0 ? 0 : v; renderTicket(); };

function maxPerp() {
  const m = mk();
  if (st.cash == null || !m.ref) return MAXQ;
  const perShare = marginOf(m.ref, st.otype === 'market') + m.ref * PERP.feeRate;
  return Math.min(MAXQ, floorQty(st.cash / perShare));
}
function liqPreview(entry, shares, margin) {
  const drop = (margin * (1 - PERP.maintRate)) / shares;
  return isLong() ? entry - drop : entry + drop;
}

function renderTicket() {
  const m = mk();
  const lim = st.otype === 'limit';
  $$('#ls button').forEach((b) => b.classList.toggle('on', b.dataset.s === st.side));
  $('#levVal').textContent = st.lev + '×';
  $$('#levpset button').forEach((b) => { b.classList.toggle('on', +b.dataset.l === st.lev); b.disabled = +b.dataset.l > st.oi.maxLev; });
  const usd = st.unit === 'usd', capP = maxPerp();
  $('#uShares').classList.toggle('on', !usd);
  $('#uUsd').classList.toggle('on', usd);
  $('#sizeU').textContent = usd ? 'tUSD' : sym();
  $('#sizeMax').textContent = wallet.address ? `Max ${usd && m.ref ? money(capP * m.ref) : shr(capP)}` : '—';
  if (document.activeElement !== $('#fSize')) $('#fSize').value = fieldStr();
  const lr = $('#limitrow'); if (lr) lr.hidden = !lim;

  const px = lim ? st.limitPrice : m.ref;         // price the ticket figures use
  const notional = px ? st.size * px : null;
  const margin = notional == null ? null : marginOf(notional, !lim);
  const fee = notional == null ? null : notional * PERP.feeRate;
  let rows;
  if (lim) {
    const cond = isLong() ? '≤' : '≥';
    const liq = (px && st.size) ? liqPreview(px, st.size, margin) : null;
    if ($('#limHint')) $('#limHint').textContent = !m.ref ? '' : px && (isLong() ? px >= m.ref : px <= m.ref) ? `mark ${money(m.ref)} · already reached, fills on the next price` : `mark ${money(m.ref)}${px ? ` · waits until the mark ${isLong() ? 'falls' : 'rises'} to ${money(px)}` : ''}`;
    $('#sizenote').textContent = (m.ref ? `${shr(st.size)} ${sym()} · ${st.lev}× · opens when mark ${cond} ${px ? money(px) : '—'}` : 'No price yet')
      + (wallet.address ? ` · ${money(st.cash)} tUSD free` : '');
    rows = [
      ['big', 'Margin', `${money(margin)} <small>tUSD</small>`],
      ['', 'Trigger', px ? `mark ${cond} ${money(px)}` : '—'],
      ['', 'Est. liq. price', money(liq)],
      ['', 'Notional', money(notional)],
      ['', 'Open fee', `0.10% · ${money(fee)}`],
    ];
  } else {
    // market: skew-priced entry preview (exact fill uses OI at execution)
    const SKEW_MAX = 100, SKEW_K = 500000;
    const before = isLong() ? (st.oi.long - st.oi.short) : (st.oi.short - st.oi.long);
    let impBps = notional == null ? 0 : Math.trunc((SKEW_MAX * (before + notional / 2)) / SKEW_K);
    impBps = Math.max(0, Math.min(SKEW_MAX, impBps));
    const entry = m.ref == null ? null : (isLong() ? m.ref * (1 + impBps / 10000) : m.ref * (1 - impBps / 10000));
    const liq = (entry == null || !st.size) ? null : liqPreview(entry, st.size, margin);
    $('#sizenote').textContent = (m.ref ? `${shr(st.size)} ${sym()} · ${st.lev}× · notional ${money(notional)}` : 'No price yet')
      + (wallet.address ? ` · ${money(st.cash)} tUSD free` : '');
    rows = [
      ['big', 'Margin', `${money(margin)} <small>tUSD</small>`],
      ['', 'Fills', `next price, at most ${BAND * 100}% ${isLong() ? 'above' : 'below'}`],
      ['', 'Est. entry', money(entry)],
      ['', 'Price impact', `${(impBps / 100).toFixed(2)}%`],
      ['', 'Liq. price', money(liq)],
      ['', 'Notional', money(notional)],
      ['', `${isLong() ? 'Long' : 'Short'} capacity`, money(sideRoom())],
      ['', 'Open fee', `0.10% · ${money(fee)}`],
    ];
  }
  $('#rows').innerHTML = rows.map(([cl, k, v]) => `<div class="r ${cl}"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');
  const closed = st.open
    ? (st.lev > PERP.closedLeverage ? `<div class="warnbox"><i>!</i><span>Last call: when the US market closes, positions above ${PERP.closedLeverage}× are cut to ${PERP.closedLeverage}×, because the price can gap before it reopens. Add margin before the close to keep the full size.</span></div>` : '')
    : `<div class="warnbox"><i>!</i><span>US market closed: the mark is the official close and the price can gap when it reopens. Until the open a new perp is capped at ${st.oi.maxLev}×${st.caps?.closed ? `, ${money(st.caps.acct.cap)} per account and ${money(st.caps.side.cap)} in all on each side of this market` : ''}, and positions above ${st.oi.maxLev}× are cut to it. A position opened now can close now; one that was open at the close closes on the first price after the open.</span></div>`;
  $('#notes').innerHTML = closed + `<div class="warnbox"><i>!</i><span>${topNote(lim)}Isolated margin. If ${esc(st.tk)} ${isLong() ? 'falls' : 'rises'} to the liq. price you lose this margin. No funding; a 10%/yr borrow fee accrues to the pool while the position is open.</span></div>`;
  $('#qline').innerHTML = `<span>${st.lev}× ${st.side}${lim ? ' · limit' : ''}</span><span>Desk perp</span>`;
  setCta();
}

function setCta(label, lock) {
  const cta = $('#cta');
  cta.className = 'cta' + (lock ? ' locked' : '');
  if (label) { cta.textContent = label; cta.disabled = !!lock; return; }
  const lim = st.otype === 'limit';
  if (!wallet.address) { cta.textContent = 'Connect wallet'; cta.disabled = false; return; }
  const m = mk();
  if (!m.ref) { cta.textContent = 'No price for this market'; cta.disabled = true; return; }
  if (!lim && lastCallPassed(m.lastCallAt)) { cta.textContent = 'Last call has passed'; cta.disabled = true; return; }
  if (!(st.size >= MIN)) { cta.textContent = `Min ${MIN} ${sym()}`; cta.disabled = true; return; }
  if (st.size > MAXQ) { cta.textContent = `Max ${MAXQ} per position`; cta.disabled = true; return; }
  const px = lim ? st.limitPrice : m.ref;
  if (lim && !(px > 0)) { cta.textContent = 'Enter a limit price'; cta.disabled = true; return; }
  const notional = st.size * px, need = marginOf(notional, !lim) + notional * PERP.feeRate;
  if (st.cash != null && need > st.cash + 1e-9) { cta.textContent = 'Not enough tUSD for margin'; cta.disabled = true; return; }
  if (st.perps.some((p) => p.ticker === st.tk && p.isLong !== isLong())) { cta.textContent = `Close your ${isLong() ? 'short' : 'long'} in ${sym()} first`; cta.disabled = true; return; }
  if (st.orders.some((o) => o.ticker === st.tk && o.isLong !== isLong())) { cta.textContent = `Your ${isLong() ? 'short' : 'long'} order in ${sym()} is still waiting`; cta.disabled = true; return; }
  if (st.waiting >= MAX_WAITING) { cta.textContent = `${MAX_WAITING} orders waiting: let one fill or cancel it`; cta.disabled = true; return; }
  if (!lim) {
    const used = isLong() ? st.oi.long : st.oi.short;
    if (st.oi.cap && used + notional > st.oi.cap + 1e-6) { cta.textContent = `${isLong() ? 'Long' : 'Short'} OI cap reached`; cta.disabled = true; return; }
    if (acctRoom() != null && notional > acctRoom() + 1e-6) { cta.textContent = `Over your ${money(st.acct.cap)} ${isLong() ? 'long' : 'short'} limit in ${sym()}`; cta.disabled = true; return; }
    if (closedRoom() != null && notional > closedRoom() + 1e-6) { cta.textContent = `Market closed: ${money(closedRoom())} left until the open`; cta.disabled = true; return; }
  }
  cta.textContent = lim ? `Place ${isLong() ? 'long' : 'short'} limit` : `${isLong() ? 'Long' : 'Short'} ${shr(st.size)} ${sym()} · ${st.lev}×`;
  cta.disabled = st.busy;
}

const typedSize = (e) => {
  const v = parseNum(e.target.value);
  if (isNaN(v) || v <= 0) st.size = 0;
  else if (st.unit === 'usd') { const r = refNow(); st.size = r ? Math.round((v / r) * 1000) / 1000 : 0; }
  else st.size = Math.round(v * 1000) / 1000;
  renderTicket();
};
$('#fSize').oninput = typedSize;
$('#fSize').onchange = (e) => { typedSize(e); e.target.value = fieldStr(); };
$$('#ticks button').forEach((b) => (b.onclick = () => { st.size = Math.max(MIN, floorQty(maxPerp() * (+b.dataset.pc))); renderTicket(); }));
$$('#unitsw button').forEach((b) => (b.onclick = () => { if (st.unit === b.dataset.u) return; st.unit = b.dataset.u; $('#fSize').value = fieldStr(); renderTicket(); }));

$('#cta').onclick = async () => {
  if (!wallet.address) return openConnect();
  if (st.busy || $('#cta').disabled) return;
  st.busy = true;
  const step = (s) => setCta(s, true);
  try {
    if (st.otype === 'limit') {
      const margin = marginOf(st.size * st.limitPrice, false);
      await placeLimit(st.tk, isLong(), st.size, margin, st.limitPrice, step);
      toast(`Limit placed: ${st.side} ${shr(st.size)} ${sym()} @ ${money(st.limitPrice)}`, 'ok', gnowebUrl());
    } else {
      await openPerp(st.tk, isLong(), st.size, marginOf(st.size * mk().ref, true), step);
      toast(`Order placed: ${st.lev}× ${st.side} ${shr(st.size)} ${sym()} fills on the next price, about a minute`, 'ok', gnowebUrl());
    }
    st.busy = false;
    await Promise.all([loadAccount(), loadReserve(), loadMarkets()]);
  } catch (e) {
    st.busy = false; toast(niceError(e), 'err'); setCta();
  }
};

/* ---------------- info ---------------- */
function renderInfo() {
  const m = mk();
  const rows = [
    ['Product', `${sym()} perp · isolated margin`],
    ['Mark', `${m.ticker}: median of the price updaters`],
    ['Fills', `on the next price, within ${BAND * 100}%`],
    ['Leverage', `up to ${st.oi.maxLev}×, ${PERP.closedLeverage}× through the close`],
    ['Closed market', st.caps ? `new perps ${money(st.caps.acct.cap)} per account, ${money(st.caps.side.cap)} per side; positions open at the close leave after the open` : '—'],
    ['Funding', 'none (mark = index)'],
    ['Liquidation', 'at 10% maintenance margin'],
    ['Trade fee', '0.10% of notional each side'],
    ['Borrow fee', '10%/yr on notional, to the pool'],
    ['OI cap', `${money(st.oi.cap)} per side, ${money(st.oi.cap / 5)} of it per account`],
    ['Contracts', `<a href="${gnowebUrl()}" target="_blank" rel="noopener">View on gnoweb</a>`],
  ];
  $('#ppane-info').innerHTML = rows.map(([k, v]) => `<div class="r"><span class="k">${k}</span><span class="v" style="font-family:var(--sans)">${v}</span></div>`).join('');
}

/* ---------------- boot ---------------- */
(async () => {
  try {
    renderTicket();
    await loadMarkets();
    runLastCall($('#mCall'), () => mk()?.lastCallAt);
    mountTry($('#trybox'), () => st.tk);
    await Promise.all([loadReserve(), loadChg(), loadMarket()]);
    chart.refresh();
    onWallet(() => loadAccount().catch(() => {}));
  } catch (e) {
    toast('Onyx RPC not reachable: ' + niceError(e), 'err');
  }
  setInterval(() => chart.refresh(), 30000);
  setInterval(() => loadMarkets().catch(() => {}), 15000);
  setInterval(() => { loadReserve().catch(() => {}); loadChg().catch(() => {}); loadMarket().catch(() => {}); }, 20000);
  setInterval(() => { if (wallet.address) loadAccount().catch(() => {}); }, 12000);
  setInterval(() => { if (wallet.address && (st.orders.some((o) => o.kind === 'market') || st.perps.some((p) => p.closing > 0))) loadAccount().catch(() => {}); }, 4000);
})();
