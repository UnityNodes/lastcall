// Spot terminal on the Gno desk: buy/sell synthetic stock tokens for tUSD. The desk
// is the counterparty at its reference price. Perps live on their own page (/perps).
// Every read/write is a real on-chain call through chain.js.
import {
  MARKETS, markets, balanceUSD, stockBalance, reserveUSD, positions,
  quote, buy, sell, marketOpen, avgEntry, readOrders, knownTicker, BAND, SPOT_FEE, MAX_WAITING, wallet, onWallet, gnowebUrl, niceError,
} from './lib/chain.js';
import { runLastCall, lastCallPassed } from './lib/lastcall.js';
import { mountHeader, toast, openConnect } from './lib/header.js';
import { esc, floorQty, parseNum } from './lib/format.js';
import { mountChart } from './lib/deskchart.js';
import { watchRefunds } from './lib/settle.js';

mountHeader('Spot');
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const qs = new URLSearchParams(location.search);

const FEE = SPOT_FEE;
const MIN = 0.001;   // min trade size in shares
const MAXQ = 10000;  // desk max per trade

const st = {
  mkts: [],
  tk: knownTicker(location.pathname.split('/')[2] || qs.get('m')),
  side: qs.get('side') === 'sell' ? 'sell' : 'buy',
  size: 1,
  unit: 'shares',   // 'shares' | 'usd' — how the Size field is entered
  cash: null,
  shares: {},
  reserve: null,
  positions: [],
  pending: [],
  avg: 0,        // avg entry price (USD/share) for the current ticker
  open: true,
  quoted: null,
  quoting: false,
  busy: false,
};
const mk = () => st.mkts.find((m) => m.ticker === st.tk) || { ticker: st.tk, name: st.tk, symbol: 's' + st.tk, ref: null };
const sym = () => mk().symbol;
const money = (x) => (x == null || isNaN(x) ? '—' : '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const shr = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 3 }));
const refNow = () => mk().ref;
const refunds = watchRefunds((o, why) => toast(`Your ${o.kind} of ${shr(o.shares)} ${o.symbol} was refunded: ${why}`, 'err'));
// String shown in the Size field for the current unit: shares verbatim, or shares×reference as tUSD.
const fieldStr = () => { if (st.unit === 'usd') { const r = refNow(); return r ? (st.size * r).toFixed(2) : ''; } return String(st.size); };

const chart = mountChart();
const cvar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// Average-entry line on the spot chart: the holder's cost basis for this market.
function drawSpotLines() {
  const held = st.shares[st.tk] || 0;
  if (wallet.address && st.avg > 0 && held > 0) {
    chart.setLines([{ price: st.avg, color: cvar('--accent') || cvar('--ink-2'), style: 0, title: 'Avg entry' }]);
  } else {
    chart.setLines([]);
  }
}
async function loadAvg() {
  st.avg = wallet.address ? await avgEntry(st.tk, wallet.address).catch(() => 0) : 0;
  drawSpotLines();
}

/* ---------------- data ---------------- */
async function loadMarkets() {
  st.mkts = await markets();
  if (!st.mkts.some((m) => m.ticker === st.tk)) st.tk = st.mkts[0]?.ticker || 'NVDA';
  renderBar(); renderMarkets(); renderTicket();
}
async function loadAccount() {
  if (!wallet.address) { st.cash = null; st.shares = {}; st.positions = []; st.pending = []; st.waiting = 0; }
  else {
    const [cash, pos, ords, ...bals] = await Promise.all([
      balanceUSD(wallet.address),
      positions(wallet.address),
      readOrders(wallet.address),
      ...MARKETS.map((m) => stockBalance(m.ticker, wallet.address)),
    ]);
    st.cash = cash; st.positions = pos; st.waiting = ords.length; st.pending = ords.filter((o) => o.kind === 'buy' || o.kind === 'sell');
    refunds(wallet.address, st.pending);
    st.shares = Object.fromEntries(MARKETS.map((m, i) => [m.ticker, bals[i]]));
  }
  renderBar(); renderMarkets(); renderBottom(); renderTicket();
  loadAvg();
}
async function loadReserve() { st.reserve = await reserveUSD().catch(() => null); renderBar(); }
async function loadMarket() { const was = st.open; st.open = await marketOpen().catch(() => st.open); renderBar(); if (st.open !== was) renderTicket(); }

/* ---------------- market bar ---------------- */
function renderBar() {
  const m = mk();
  $('#symTxt').textContent = sym();
  $('#mref').textContent = money(m.ref);
  $('#mhold').textContent = wallet.address ? `${shr(st.shares[st.tk] || 0)} ${sym()}` : '—';
  $('#mcash').textContent = wallet.address ? `${money(st.cash)}` : '—';
  $('#mreserve').textContent = money(st.reserve);
  const desk = $('#deskSt'); if (desk) desk.innerHTML = m.lastCallAt && !lastCallPassed(m.lastCallAt) ? '<span class="dot"></span>quoting' : '<span class="neg">last call passed</span>';
  const msEl = $('#mState'); if (msEl) msEl.innerHTML = st.open ? '<b class="pos">Open</b>' : '<b class="neg">Closed</b>';
  $('#tname').textContent = `${m.name} · ${sym()}`;
  $('#tmark').textContent = money(m.ref);
  $('#sizeU').textContent = st.unit === 'usd' ? 'tUSD' : sym();
  $('#uShares').textContent = sym();
  const toPerp = $('#toPerp'); if (toPerp) toPerp.href = `/perps/${st.tk}`;
  document.title = `${sym()} — LastCall`;
  renderInfo();
  chart.setMarket(st.tk, sym());
}

function renderMarkets() {
  const head = '<thead><tr><th>Market</th><th class="num">Reference</th><th class="num">Your shares</th><th class="num">Value</th></tr></thead>';
  const body = st.mkts.map((m) => {
    const held = st.shares[m.ticker] || 0;
    const val = m.ref == null ? null : held * m.ref;
    return `<tr class="${m.ticker === st.tk ? 'sel' : ''}"><td class="px" data-tk="${m.ticker}"><b>${esc(m.symbol)}</b> <span class="faint">${esc(m.name)}</span></td>
      <td class="num">${money(m.ref)}</td><td class="num">${wallet.address ? shr(held) : '—'}</td><td class="num">${wallet.address && val ? money(val) : '—'}</td></tr>`;
  }).join('');
  $('#mkt').innerHTML = head + '<tbody>' + body + '</tbody>';
  $$('#mkt td.px').forEach((td) => (td.onclick = () => setMarket(td.dataset.tk)));
}

/* ---------------- bottom: holdings ---------------- */
function renderBottom() {
  const pane = $('#bpane');
  if (!wallet.address) { pane.innerHTML = '<div class="empty-note">Connect your wallet to see holdings</div>'; return; }
  if (!st.positions.length) { pane.innerHTML = '<div class="empty-note">No stock yet — buy a market to open a position</div>'; return; }
  pane.innerHTML = `<table class="ptab"><thead><tr><th>Market</th><th class="num">Shares</th><th class="num">Reference</th><th class="num">Value</th></tr></thead><tbody>${
    st.positions.map((p) => `<tr><td><b>${esc(p.symbol)}</b> <span class="faint">${esc(p.name)}</span></td>
      <td class="num">${shr(p.shares)}</td><td class="num">${money(p.ref)}</td><td class="num">${money(p.value)}</td></tr>`).join('')
  }</tbody></table>`;
}

/* market picker dropdown */
function renderMList() {
  $('#mlist').innerHTML = '<div class="mh"><span>Market</span><span>Reference</span><span>Yours</span></div>' + st.mkts.map((m) =>
    `<button role="option" data-tk="${m.ticker}" class="${m.ticker === st.tk ? 'on' : ''}"><span><b>${esc(m.symbol)}</b><small>${esc(m.name)} · ${m.ticker} ref.</small></span><span class="num">${money(m.ref)}</span><span class="num">${wallet.address ? shr(st.shares[m.ticker] || 0) : '—'}</span></button>`).join('');
  $$('#mlist button').forEach((b) => (b.onclick = () => { closeMList(); setMarket(b.dataset.tk); }));
}
function openMList() { const r = $('#symBtn').getBoundingClientRect(), l = $('#mlist'); l.style.left = Math.max(12, r.left) + 'px'; l.style.top = r.bottom + 6 + 'px'; renderMList(); l.hidden = false; $('#symBtn').setAttribute('aria-expanded', 'true'); }
function closeMList() { $('#mlist').hidden = true; $('#symBtn').setAttribute('aria-expanded', 'false'); }
$('#symBtn').onclick = (e) => { e.stopPropagation(); $('#mlist').hidden ? openMList() : closeMList(); };
document.addEventListener('click', (e) => { if (!e.target.closest('#mlist')) closeMList(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMList(); });

function setMarket(tk) {
  if (tk === st.tk) return;
  st.tk = tk; st.quoted = null; st.avg = 0;
  history.replaceState(null, '', `/spot/${tk}${location.hash}`);
  renderBar(); renderMarkets(); renderTicket(); scheduleQuote(); loadAvg();
}

/* ---------------- side ---------------- */
$$('.bs button').forEach((b) => (b.onclick = () => {
  st.side = b.dataset.s; st.quoted = null;
  if (st.side === 'sell') { const c = maxSpot(); if (st.size > c) st.size = c; }
  renderTicket(); scheduleQuote();
}));

/* ---------------- ticket ---------------- */
function maxSpot() {
  const m = mk();
  if (st.side === 'sell') return Math.min(MAXQ, floorQty(st.shares[st.tk] || 0));
  if (st.cash == null || !m.ref) return MAXQ;
  return Math.min(MAXQ, floorQty(st.cash / (m.ref * (1 + BAND) * (1 + FEE))));
}

function renderTicket() {
  const m = mk();
  $$('.bs button').forEach((b) => b.classList.toggle('on', b.dataset.s === st.side));
  const cap = maxSpot();
  const usd = st.unit === 'usd';
  $('#uShares').classList.toggle('on', !usd);
  $('#uUsd').classList.toggle('on', usd);
  $('#sizeU').textContent = usd ? 'tUSD' : sym();
  $('#sizeMax').textContent = wallet.address ? `Max ${usd && m.ref ? money(cap * m.ref) : shr(cap)}` : '—';
  if (document.activeElement !== $('#fSize')) $('#fSize').value = fieldStr();
  const refVal = m.ref ? st.size * m.ref : null;

  const conv = usd
    ? (m.ref ? `≈ ${shr(st.size)} ${sym()} at reference` : 'No price yet')
    : (m.ref ? `≈ ${money(refVal)} at reference` : 'No price yet');
  $('#sizenote').textContent = conv
    + (wallet.address ? ` · you have ${shr(st.shares[st.tk] || 0)} ${sym()} · ${money(st.cash)} tUSD` : '');
  const q = st.quoted && st.quoted.side === st.side && st.quoted.tk === st.tk && st.quoted.size === st.size ? st.quoted.amount : null;
  const est = refVal == null ? null : st.side === 'buy' ? refVal * (1 + FEE) : refVal * (1 - FEE);
  const amt = q != null ? q : est;
  const rows = [
    ['big', st.side === 'buy' ? 'You pay about' : 'You receive about', `${money(amt)} <small>tUSD</small>`],
    ['', 'Reference value', money(refVal)],
    ['', 'Fills', `next price, at most ${BAND * 100}% ${st.side === 'buy' ? 'above' : 'below'}`],
    st.side === 'buy' ? ['', 'Held until it fills', money(refVal == null ? null : refVal * (1 + BAND) * (1 + FEE))] : ['', 'Shares held until it fills', `${shr(st.size)} ${sym()}`],
    ['', 'Fee', '0.30% · included'],
  ];
  $('#rows').innerHTML = rows.map(([cl, k, v]) => `<div class="r ${cl}"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');
  const waiting = st.pending.length ? `<div class="warnbox"><i>i</i><span>${st.pending.length === 1 ? 'One order is' : `${st.pending.length} orders are`} waiting for the next price.</span></div>` : '';
  const closed = st.open === false ? '<div class="warnbox"><i>!</i><span>US market closed: spot buys and sells wait for the US open, because everyone already knows the closing price. <a href="/perps">Perps</a> keep trading at up to 2× until then.</span></div>' : '';
  $('#notes').innerHTML = closed + waiting + (st.side === 'sell'
    ? `<div class="warnbox"><i>i</i><span>The order fills on the next desk price, so nobody trades on a price they already know. Your ${esc(sym())} are held until then; if the price falls more than ${BAND * 100}% they come back.</span></div>`
    : `<div class="warnbox"><i>i</i><span>The order fills on the next desk price, so nobody trades on a price they already know. tUSD for up to ${BAND * 100}% above the price now is held and the rest comes back when it fills.</span></div>`);
  $('#qline').innerHTML = st.quoting ? '<span>getting desk price…</span><span>Desk price</span>'
    : q != null ? '<span>at the price now; fills on the next one</span><span>Desk price</span>' : '<span>estimate at the price now</span><span>Desk price</span>';
  setCta();
}

function setCta(label, lock) {
  const cta = $('#cta');
  cta.className = 'cta' + (lock ? ' locked' : '');
  if (label) { cta.textContent = label; cta.disabled = !!lock; return; }
  if (st.open === false) { cta.textContent = 'Market closed: spot trades in US hours'; cta.disabled = true; return; }
  if (!wallet.address) { cta.textContent = 'Connect wallet'; cta.disabled = false; return; }
  const m = mk();
  if (!m.ref) { cta.textContent = 'No price for this market'; cta.disabled = true; return; }
  if (lastCallPassed(m.lastCallAt)) { cta.textContent = 'Last call has passed'; cta.disabled = true; return; }
  if (!(st.size >= MIN)) { cta.textContent = `Min ${MIN} ${sym()}`; cta.disabled = true; return; }
  if (st.size > MAXQ) { cta.textContent = `Max ${MAXQ} per trade`; cta.disabled = true; return; }
  if (st.side === 'sell' && st.size > (st.shares[st.tk] || 0) + 1e-9) { cta.textContent = st.pending.some((o) => o.kind === 'buy' && o.ticker === st.tk) ? `Not enough ${sym()} until your buy fills` : `Not enough ${sym()}`; cta.disabled = true; return; }
  if (st.waiting >= MAX_WAITING) { cta.textContent = `${MAX_WAITING} orders waiting: let one fill`; cta.disabled = true; return; }
  const est = st.size * m.ref * (1 + BAND) * (1 + FEE);
  if (st.side === 'buy' && st.cash != null && est > st.cash + 1e-9) { cta.textContent = 'Not enough tUSD'; cta.disabled = true; return; }
  cta.textContent = `${st.side === 'buy' ? 'Buy' : 'Sell'} ${shr(st.size)} ${sym()}`;
  cta.disabled = st.busy;
}

/* spot on-chain quote (debounced) */
let qT;
function scheduleQuote() {
  clearTimeout(qT);
  const m = mk();
  if (!m.ref || !(st.size >= MIN) || st.size > MAXQ) { st.quoted = null; return; }
  st.quoting = true; $('#qline').innerHTML = '<span>getting desk price…</span><span>Desk price</span>';
  qT = setTimeout(async () => {
    const side = st.side, tk = st.tk, size = st.size;
    try {
      const amount = await quote(side, tk, size);
      if (side === st.side && tk === st.tk && size === st.size) st.quoted = amount == null ? null : { side, tk, size, amount };
    } catch { st.quoted = null; }
    st.quoting = false; renderTicket();
  }, 280);
}

const typedSize = (e) => {
  const v = parseNum(e.target.value);
  if (isNaN(v) || v <= 0) st.size = 0;
  else if (st.unit === 'usd') { const r = refNow(); st.size = r ? Math.round((v / r) * 1000) / 1000 : 0; }
  else st.size = Math.round(v * 1000) / 1000;
  st.quoted = null; renderTicket(); scheduleQuote();
};
$('#fSize').oninput = typedSize;
$('#fSize').onchange = (e) => { typedSize(e); e.target.value = fieldStr(); };
$$('#unitsw button').forEach((b) => (b.onclick = () => { if (st.unit === b.dataset.u) return; st.unit = b.dataset.u; $('#fSize').value = fieldStr(); renderTicket(); }));
$$('#ticks button').forEach((b) => (b.onclick = () => { const cap = maxSpot(), p = +b.dataset.pc; st.size = Math.max(MIN, floorQty(cap * p)); st.quoted = null; renderTicket(); scheduleQuote(); }));

$('#cta').onclick = async () => {
  if (!wallet.address) return openConnect();
  if (st.busy || $('#cta').disabled) return;
  st.busy = true;
  const step = (s) => setCta(s, true);
  try {
    const fn = st.side === 'buy' ? buy : sell;
    await fn(st.tk, st.size, step);
    toast(`Order placed: ${st.side} ${shr(st.size)} ${sym()} fills on the next price, about a minute`, 'ok', gnowebUrl());
    st.busy = false; st.quoted = null;
    await Promise.all([loadAccount(), loadReserve(), loadMarkets()]);
    scheduleQuote();
  } catch (e) {
    st.busy = false; toast(niceError(e), 'err'); setCta();
  }
};

/* ---------------- info ---------------- */
function renderInfo() {
  const m = mk();
  const rows = [
    ['Underlying', `${sym()} · synthetic test token`],
    ['Reference', `${m.ticker} stock price, median of the price updaters`],
    ['Settlement', `mint / burn on the next price, within ${BAND * 100}%`],
    ['Counterparty', 'the LastCall desk'],
    ['Payouts', 'tUSD desk reserve'],
    ['Fee', '0.30% each side, included'],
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
    await loadReserve();
    loadMarket();
    chart.refresh();
    scheduleQuote();
    onWallet(() => loadAccount().catch(() => {}));
  } catch (e) {
    toast('Onyx RPC not reachable: ' + niceError(e), 'err');
  }
  setInterval(() => chart.refresh(), 30000);
  setInterval(() => loadMarkets().catch(() => {}), 15000);
  setInterval(() => { loadReserve().catch(() => {}); loadMarket().catch(() => {}); }, 20000);
  setInterval(() => { if (wallet.address) loadAccount().catch(() => {}); }, 12000);
  setInterval(() => { if (wallet.address && st.pending.length) loadAccount().catch(() => {}); }, 4000);
})();
