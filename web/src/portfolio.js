// Spot + perp portfolio: tUSD cash, stock holdings, open perps and the total value,
// all read live from the Onyx desk.
import { NET, wallet, onWallet, balanceUSD, positions, perps, avgEntry } from './lib/chain.js';
import { mountHeader, openConnect } from './lib/header.js';
import { esc } from './lib/format.js';

// AvgEntry needs the vitadesk8 realm; on older realms it is hidden gracefully.
const AVG_ON = /vitadesk8/.test(NET.desk);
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
    return;
  }
  const [cash, pos, pps] = await Promise.all([balanceUSD(wallet.address), positions(wallet.address), perps(wallet.address)]);
  // Fetch per-market average entry (cost basis). Lets the UI show spot P&L the same
  // way it does for perps. Silently 0 on realms without AvgEntry.
  const avgs = AVG_ON ? await Promise.all(pos.map((p) => avgEntry(p.ticker, wallet.address).catch(() => 0))) : pos.map(() => 0);
  for (let i = 0; i < pos.length; i++) {
    const a = avgs[i];
    pos[i].avg = a;
    pos[i].spotPnl = a > 0 && pos[i].ref != null ? (pos[i].ref - a) * pos[i].shares : null;
    pos[i].spotRoi = a > 0 && pos[i].ref != null ? ((pos[i].ref - a) / a) * 100 : null;
  }
  const stockVal = pos.reduce((s, p) => s + (p.value || 0), 0);
  const stockPnl = pos.reduce((s, p) => s + (p.spotPnl || 0), 0);
  const perpEquity = pps.reduce((s, p) => s + p.margin + p.pnl, 0);
  const total = (cash || 0) + stockVal + perpEquity;

  const cards = [
    ['Total value', money(total), 'total'],
    ['tUSD (cash)', money(cash), ''],
    ...(AVG_ON && pos.length ? [['Spot P&L', signedMoney(stockPnl), stockPnl >= 0 ? 'pos' : 'neg']] : []),
    ...(pps.length ? [['Perp equity', money(perpEquity), '']] : []),
    ...pos.map((p) => [esc(p.symbol), `${shr(p.shares)}`, '']),
  ];
  $('#bal').innerHTML = cards.map(([k, v, cls]) => `<div class="card ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');

  let html = '';
  const spotHead = AVG_ON
    ? '<th class="num">Avg entry</th><th class="num">Reference</th><th class="num">Value</th><th class="num">P&L</th>'
    : '<th class="num">Reference</th><th class="num">Value</th>';
  html += !pos.length
    ? '<div class="empty-note">No stock yet — open a position on <a href="trade.html">Trade</a></div>'
    : `<table class="ptab"><thead><tr><th>Market</th><th class="num">Shares</th>${spotHead}</tr></thead><tbody>${
        pos.map((p) => {
          const pnlCls = p.spotPnl == null ? '' : p.spotPnl >= 0 ? 'pos' : 'neg';
          const extra = AVG_ON
            ? `<td class="num">${money(p.avg || null)}</td><td class="num">${money(p.ref)}</td><td class="num">${money(p.value)}</td><td class="num ${pnlCls}">${p.spotPnl == null ? '—' : `${signedMoney(p.spotPnl)} <span class="faint">${signedPct(p.spotRoi)}</span>`}</td>`
            : `<td class="num">${money(p.ref)}</td><td class="num">${money(p.value)}</td>`;
          return `<tr><td><b>${esc(p.symbol)}</b> <span class="faint">${esc(p.name)}</span></td>
            <td class="num">${shr(p.shares)}</td>${extra}</tr>`;
        }).join('')
      }</tbody></table>`;

  if (pps.length) {
    html += `<div class="perphead">Perps</div><table class="ptab"><thead><tr><th>Market</th><th>Side</th><th class="num">Size</th><th class="num">Entry</th><th class="num">Mark</th><th class="num">Liq.</th><th class="num">Margin</th><th class="num">PnL</th></tr></thead><tbody>${
      pps.map((p) => {
        const atRisk = p.isLong ? p.mark <= p.liq : p.mark >= p.liq;
        return `<tr><td><b>${esc(p.symbol)}</b></td><td><span class="chip ${p.isLong ? 'open' : 'warn'}">${p.isLong ? 'Long' : 'Short'}</span></td>
          <td class="num">${shr(p.shares)}</td><td class="num">${money(p.entry)}</td><td class="num">${money(p.mark)}</td>
          <td class="num ${atRisk ? 'neg' : ''}">${money(p.liq)}</td><td class="num">${money(p.margin)}</td>
          <td class="num ${p.pnl >= 0 ? 'pos' : 'neg'}">${signedMoney(p.pnl)}</td></tr>`;
      }).join('')
    }</tbody></table><p class="perpnote">Close perps on <a href="trade.html?mode=perp">Trade</a>.</p>`;
  }
  $('#bpane').innerHTML = html;
}

onWallet(() => load().catch(() => {}));
setInterval(() => load().catch(() => {}), 12000);
