// Live reference prices on the landing's five market cards, read from the Onyx desk, plus the
// day/night switch that drives the particle logo. No desk server — chain.js reads the RPC directly.
import { markets } from './lib/chain.js';
import { initFavicon } from './lib/favicon.js';
import { mountSwitch, onTheme, theme } from './lib/theme.js';

const fmt = (x) => '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

initFavicon();
// day/night switch in the landing header; the particle logo follows the theme
window.CB = window.CB || {};
window.CB.dark = theme() === 'dark';
mountSwitch(document.getElementById('dnslot'));
onTheme((t) => { window.CB.dark = t === 'dark'; window.CB.retheme?.(); });

async function update() {
  const ms = await markets();
  for (const m of ms) {
    const card = document.querySelector(`#mk a[href="trade.html?m=${m.ticker}"]`);
    if (!card || m.ref == null) continue;
    const p = card.querySelector('.p');
    if (p) p.textContent = fmt(m.ref);
    const c = card.querySelector('.c');
    if (c) c.innerHTML = `<b>${fmt(m.ref)}</b> ${m.ticker} ref.`;
  }
  // hero's sNVDA example uses the live reference price, not a frozen number
  const nvda = ms.find((m) => m.ticker === 'NVDA');
  const hp = document.getElementById('heroPx');
  if (hp && nvda && nvda.ref != null) hp.innerHTML = `${fmt(nvda.ref)}<small>tUSD</small>`;
}
update().catch(() => {});
setInterval(() => update().catch(() => {}), 30000);
