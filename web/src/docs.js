import { NET, MARKETS, symbolOf, gnowebUrl } from './lib/chain.js';
import { mountHeader } from './lib/header.js';

mountHeader('Docs');

const rows = [
  ['Vita desk realm', `<a href="${gnowebUrl()}" target="_blank" rel="noopener">${NET.desk}</a>`],
  ['Test USD', 'tUSD · GRC20, issued by the desk realm'],
  ...MARKETS.map((m) => [m.name, `${symbolOf(m.ticker)} · GRC20, issued by the desk realm`]),
];
document.getElementById('ctr').innerHTML = rows.map(([n, a]) => `<tr><td>${n}</td><td class="mono">${a}</td></tr>`).join('');
