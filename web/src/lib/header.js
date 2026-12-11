// Shared top bar, Adena connect and toasts for every app page. All chain access is Gno (Onyx testnet)
// through chain.js — no EVM, no desk server.
import { connect, disconnect, onWallet, onRpcHealth, wallet, hasWallet, WALLETS } from './chain.js';
import { short, esc } from './format.js';
import { initFavicon } from './favicon.js';
import { mountSwitch } from './theme.js';

const LOGO = '<img src="/logo-128.png" alt="" width="26" height="26" style="object-fit:contain">';
const NAV = [['/spot', 'Spot'], ['/perps', 'Perps'], ['/earn', 'Earn'], ['/portfolio', 'Portfolio'], ['/faucet', 'Faucet'], ['/docs', 'Docs'], ['/demo', 'Demo']];

export function mountHeader(active) {
  const el = document.getElementById('top');
  el.className = 'top';
  el.innerHTML = `<a class="logo" href="/">${LOGO}LastCall</a>
    <nav class="main">${NAV.map(([h, t]) => `<a href="${h}" class="${t === active ? 'on' : ''}">${t}</a>`).join('')}</nav>
    <span class="sp"></span><span id="dnslot" style="display:inline-flex"></span>
    <span class="netsw" id="netsw"><button class="on" disabled>Onyx<small>testnet</small></button></span>
    <div class="wbox" id="wbox"></div>
    <button class="menuBtn" id="menuBtn" aria-label="Menu" aria-expanded="false"><span></span><span></span></button>
    <nav class="mnav" id="mnav" hidden>${NAV.map(([h, t]) => `<a href="${h}" class="${t === active ? 'on' : ''}">${t}</a>`).join('')}<span class="netsw" id="netsw2"><button class="on" disabled>Onyx<small>testnet</small></button></span></nav>`;
  mountSwitch(document.getElementById('dnslot'));
  const mb = document.getElementById('menuBtn'), mn = document.getElementById('mnav');
  mb.onclick = (e) => { e.stopPropagation(); mn.hidden = !mn.hidden; mb.setAttribute('aria-expanded', String(!mn.hidden)); };
  document.addEventListener('click', (e) => { if (!e.target.closest('#mnav')) { mn.hidden = true; mb.setAttribute('aria-expanded', 'false'); } });
  onWallet(renderWallet);
  mountRpcBanner(el, active);
  initFavicon();
  if (!document.getElementById('toast')) document.body.insertAdjacentHTML('beforeend', '<div class="toast" id="toast" role="status" hidden></div>');
  if (!document.getElementById('wm-style')) {
    const s = document.createElement('style');
    s.id = 'wm-style';
    s.textContent = `.wallet-menu{position:fixed;z-index:200;min-width:244px;background:var(--s1);border:1px solid var(--line);border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.28);padding:8px;display:grid;gap:3px}
.wallet-menu .wm-h{font:600 11.5px var(--mono,inherit);color:var(--ink-3);padding:6px 8px 4px}
.wallet-menu .wm-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 10px;border-radius:9px;text-decoration:none;color:var(--ink);transition:background .15s}
.wallet-menu .wm-row:hover{background:var(--s2)}
.wallet-menu .wm-row b{font-size:14px;font-weight:600;display:block}
.wallet-menu .wm-row small{font-size:11.5px;color:var(--ink-3)}
.wallet-menu .wm-go{font:500 12px var(--mono,inherit);color:var(--accent);white-space:nowrap}
.wallet-menu .wm-retry{margin-top:5px;padding:9px;border-radius:9px;background:var(--accent);color:#fff;font-size:13px;font-weight:600;width:100%}`;
    document.head.appendChild(s);
  }
}

function mountRpcBanner(top, active) {
  if (document.getElementById('rpcdown')) return;
  top.insertAdjacentHTML('afterend', `<div class="rpcdown" id="rpcdown" role="status" hidden><b>Onyx testnet is not answering right now.</b> Prices, balances and orders show once it is back; this page keeps retrying.${active === 'Demo' ? '' : ' Meanwhile <a href="/demo">the 1:37 video</a> shows the desk working.'}</div>`);
  if (!document.getElementById('rpcdown-style')) {
    const s = document.createElement('style');
    s.id = 'rpcdown-style';
    s.textContent = '.rpcdown{margin:10px auto 0;max-width:min(1180px,calc(100vw - 24px));padding:10px 14px;border-radius:10px;background:var(--warn-bg);border:1px solid var(--warn);color:var(--ink);font-size:13px;line-height:1.45}.rpcdown b{font-weight:600}.rpcdown a{color:var(--accent);font-weight:600}';
    document.head.appendChild(s);
  }
  const bar = document.getElementById('rpcdown');
  onRpcHealth((h) => { bar.hidden = !h.down; });
}

function renderWallet(w) {
  const box = document.getElementById('wbox');
  if (!box) return;
  if (!w.address) {
    box.innerHTML = `<button class="btn-sign" id="signBtn"><i></i>Connect wallet</button>`;
    document.getElementById('signBtn').onclick = connectFlow;
  } else {
    box.innerHTML = `<button class="acct" id="acctBtn" title="${w.address}"><span class="dot"></span>${short(w.address)}</button>`;
    document.getElementById('acctBtn').onclick = () => { if (confirm('Disconnect wallet?')) disconnect(); };
  }
}

async function run(fn, ...a) {
  try { await fn(...a); } catch (e) { toast(e?.message || 'Wallet error', 'err'); }
}

// One injected provider serves every Gno wallet, so if one is installed we connect
// straight away; if none is, we show the install picker.
async function connectFlow() {
  if (hasWallet()) return run(connect);
  showWalletMenu();
}
export function openConnect() { connectFlow(); }

let wmEl;
function showWalletMenu() {
  closeWalletMenu();
  const anchor = document.getElementById('wbox') || document.body;
  wmEl = document.createElement('div');
  wmEl.className = 'wallet-menu';
  wmEl.innerHTML = `<div class="wm-h">Choose a Gno wallet</div>${WALLETS.map((w) =>
    `<a class="wm-row" href="${w.url}" target="_blank" rel="noopener"><span><b>${esc(w.name)}</b><small>${esc(w.note)}</small></span><span class="wm-go">Install ↗</span></a>`).join('')
  }<button class="wm-retry" id="wmRetry">I've installed one — connect</button>`;
  document.body.appendChild(wmEl);
  const r = anchor.getBoundingClientRect();
  wmEl.style.top = (r.bottom + 8) + 'px';
  wmEl.style.right = Math.max(12, window.innerWidth - r.right) + 'px';
  document.getElementById('wmRetry').onclick = () => { closeWalletMenu(); run(connect); };
  setTimeout(() => document.addEventListener('click', onWmDoc), 0);
}
function onWmDoc(e) { if (wmEl && !wmEl.contains(e.target) && !e.target.closest('#signBtn')) closeWalletMenu(); }
function closeWalletMenu() { if (wmEl) { wmEl.remove(); wmEl = null; document.removeEventListener('click', onWmDoc); } }

let tt;
/** toast(message, kind, url?) — url is an optional gnoweb/explorer link shown as "View on gnoweb". */
export function toast(msg, kind = 'ok', url) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.className = 'toast ' + kind;
  t.innerHTML = `<span>${esc(msg)}</span>${url ? `<a href="${url}" target="_blank" rel="noopener">View on gnoweb</a>` : ''}`;
  t.hidden = false;
  clearTimeout(tt);
  tt = setTimeout(() => (t.hidden = true), kind === 'err' ? 8000 : 6000);
}
