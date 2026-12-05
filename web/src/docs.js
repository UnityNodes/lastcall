import { NET, MARKETS, symbolOf, gnowebUrl, deskKeys } from './lib/chain.js';
import { mountHeader } from './lib/header.js';

mountHeader('Docs');

const contracts = [
  ['LastCall desk realm', `<a href="${gnowebUrl()}" target="_blank" rel="noopener">${NET.desk}</a>`],
  ['Test USD', 'tUSD · GRC20, issued by the desk realm'],
  ...MARKETS.map((m) => [m.name, `${symbolOf(m.ticker)} · GRC20, issued by the desk realm`]),
];
const table = document.getElementById('ctr');
const draw = (rows) => { table.innerHTML = rows.map(([n, a]) => `<tr><td>${n}</td><td class="mono">${a}</td></tr>`).join(''); };
draw(contracts);

deskKeys().then(({ admin, updaters, quorum, reserve }) => draw([
  ...contracts,
  ['Admin key', admin || '—'],
  [`Price updaters${quorum ? `, ${quorum} of ${updaters.length} must agree` : ''}`, updaters.length ? updaters.join('<br>') : '—'],
  ['Desk reserve account', reserve || '—'],
])).catch(() => {});
