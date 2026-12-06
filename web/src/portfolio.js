// Spot + perp portfolio: tUSD cash, stock holdings, open perps and the total value,
// all read live from the Onyx desk.
import { wallet, onWallet, balanceUSD, positions, perps, ordersOf, avgEntry, history, SPOT_FEE } from './lib/chain.js';
import { describe } from './lib/history.js';
import { mountHeader, openConnect } from './lib/header.js';
import { esc } from './lib/format.js';

const signedPct = (x) => (x == null || isNaN(x) ? '—' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2) + '%');

mountHeader('Portfolio');
const $ = (s) => document.querySelector(s);
const money = (x) => (x == null || isNaN(x) ? '—' : '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const signedMoney = (x) => (x == null || isNaN(x) ? '—' : (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const shr = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 3 }));

async function load() {
  if (!wallet.address) {
    $('#bal').innerHTML = '<div class="card signed-out"><span>Connect your wallet to see balances and holdings</span><button class="sbtn acc" id="pSign">Connect wallet</button></div>';
    $('#pSign').onclick = openConnect;
    $('#bpane').innerHTML = '<div class="empty-note">No holdings</div>';
    $('#hpane').innerHTML = '<div class="empty-note">Connect your wallet to see your trades</div>';
    return;
  }
  const [cash, pos, pps, ords] = await Promise.all([balanceUSD(wallet.address), positions(wallet.address), perps(wallet.address), ordersOf(wallet.address)]);
  const avgs = await Promise.all(pos.map((p) => avgEntry(p.ticker, wallet.address).catch(() => 0)));
  for (let i = 0; i < pos.length; i++) {
    const a = avgs[i];
    pos[i].avg = a;
    const cost = a * (1 + SPOT_FEE), net = pos[i].ref == null ? null : pos[i].ref * (1 - SPOT_FEE);
    pos[i].spotPnl = a > 0 && net != null ? (net - cost) * pos[i].shares : null;
    pos[i].spotRoi = a > 0 && net != null ? ((net - cost) / cost) * 100 : null;
  }
  const stockVal = pos.reduce((s, p) => s + (p.value || 0), 0);
  const stockPnl = pos.reduce((s, p) => s + (p.spotPnl || 0), 0);
  const perpEquity = pps.reduce((s, p) => s + Math.max(0, p.margin + p.net), 0);
  const held = ords.reduce((s, o) => s + (o.kind === 'sell' ? o.shares * o.mark : o.margin + o.fee), 0);
  const total = (cash || 0) + stockVal + perpEquity + held;

  const cards = [
    ['Total value', money(total), 'total'],
    ['tUSD (cash)', money(cash), ''],
    ...(pos.length ? [['Spot P&L after fees', signedMoney(stockPnl), stockPnl >= 0 ? 'pos' : 'neg']] : []),
    ...(pps.length ? [['Perp equity', money(perpEquity), '']] : []),
    ...(ords.length ? [['Held in orders', money(held), '']] : []),
    ...pos.map((p) => [esc(p.symbol), `${shr(p.shares)}`, '']),
  ];
  $('#bal').innerHTML = cards.map(([k, v, cls]) => `<div class="card ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');

  let html = '';
  const spotHead = '<th class="num">Avg entry</th><th class="num">Reference</th><th class="num">Value</th><th class="num">P&L</th>';
  html += !pos.length
    ? '<div class="empty-note">No stock yet — open a position on <a href="trade.html">Trade</a></div>'
    : `<table class="ptab"><thead><tr><th>Market</th><th class="num">Shares</th>${spotHead}</tr></thead><tbody>${
        pos.map((p) => {
          const pnlCls = p.spotPnl == null ? '' : p.spotPnl >= 0 ? 'pos' : 'neg';
          const extra = `<td class="num">${money(p.avg || null)}</td><td class="num">${money(p.ref)}</td><td class="num">${money(p.value)}</td><td class="num ${pnlCls}">${p.spotPnl == null ? '—' : `${signedMoney(p.spotPnl)} <span class="faint">${signedPct(p.spotRoi)}</span>`}</td>`;
          return `<tr><td><b>${esc(p.symbol)}</b> <span class="faint">${esc(p.name)}</span></td>
            <td class="num">${shr(p.shares)}</td>${extra}</tr>`;
        }).join('')
      }</tbody></table>`;

  if (pps.length) {
    html += `<div class="perphead">Perps</div><table class="ptab"><thead><tr><th>Market</th><th>Side</th><th class="num">Size</th><th class="num">Entry</th><th class="num">Mark</th><th class="num">Liq.</th><th class="num">Margin</th><th class="num" title="What closing now would pay, minus your margin: after the close fee and the borrow fee">PnL net</th></tr></thead><tbody>${
      pps.map((p) => {
        const atRisk = p.isLong ? p.mark <= p.liq : p.mark >= p.liq;
        return `<tr><td><b>${esc(p.symbol)}</b></td><td><span class="chip ${p.isLong ? 'open' : 'warn'}">${p.isLong ? 'Long' : 'Short'}</span></td>
          <td class="num">${shr(p.shares)}</td><td class="num">${money(p.entry)}</td><td class="num">${money(p.mark)}</td>
          <td class="num ${atRisk ? 'neg' : ''}">${money(p.liq)}</td><td class="num">${money(p.margin)}</td>
          <td class="num ${p.net >= 0 ? 'pos' : 'neg'}" title="Before fees ${signedMoney(p.pnl)}">${signedMoney(p.net)}</td></tr>`;
      }).join('')
    }</tbody></table><p class="perpnote">Close perps on <a href="perp.html">Perps</a>.</p>`;
  }
  if (ords.length) {
    const what = { market: (o) => `${o.isLong ? 'Long' : 'Short'} perp`, limit: (o) => `${o.isLong ? 'Long' : 'Short'} limit`, buy: () => 'Buy', sell: () => 'Sell' };
    html += `<div class="perphead">Orders</div><table class="ptab"><thead><tr><th>Market</th><th>Order</th><th class="num">Size</th><th class="num">Price</th><th class="num">Held</th></tr></thead><tbody>${
      ords.map((o) => `<tr><td><b>${esc(o.symbol)}</b></td><td>${(what[o.kind] || (() => o.kind))(o)}</td><td class="num">${shr(o.shares)}</td>
        <td class="num">${o.kind === 'limit' ? money(o.limit) : `next price, worst ${money(o.limit)}`}</td><td class="num">${o.kind === 'sell' ? `${shr(o.shares)} ${esc(o.symbol)}` : money(o.margin + o.fee)}</td></tr>`).join('')
    }</tbody></table>`;
  }
  $('#bpane').innerHTML = html;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

async function loadHistory() {
  if (!wallet.address) return;
  let events;
  try {
    events = await history(wallet.address);
  }
  catch { $('#hpane').innerHTML = '<div class="empty-note">The Onyx indexer is not answering, history will be back shortly</div>'; return; }
  $('#hpane').innerHTML = !events.length
    ? '<div class="empty-note">No trades yet</div>'
    : `<table class="ptab"><thead><tr><th>When</th><th>Action</th><th>Detail</th><th class="num">tUSD</th></tr></thead><tbody>${
        events.map((ev) => {
          const d = describe(ev);
          const cls = d.usd == null ? '' : d.usd >= 0 ? 'pos' : 'neg';
          return `<tr><td class="when">${when(ev.time)}</td><td><b>${esc(d.action)}</b></td><td class="faint">${esc(d.detail)}</td>
            <td class="num ${cls}">${d.usd == null ? '—' : signedMoney(d.usd)}</td></tr>`;
        }).join('')
      }</tbody></table>`;
}

onWallet(() => { load().catch(() => {}); loadHistory(); });
setInterval(() => load().catch(() => {}), 12000);
setInterval(() => loadHistory(), 30000);
