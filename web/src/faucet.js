import { wallet, onWallet, faucet, balanceUSD, niceError, gnowebUrl, NET } from './lib/chain.js';
import { mountHeader, toast, openConnect } from './lib/header.js';
import { esc } from './lib/format.js';

mountHeader('Faucet');
const $ = (s) => document.querySelector(s);
const num = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 2 }));

// GNOT (gas) comes from the shared Gno testnet faucet — captcha-gated, so it stays a manual link.
$('#gnotList').innerHTML = `<div class="frow">
    <span><b>Gno testnet faucet</b><small>Paste your Adena address · solve the captcha</small></span>
    <a class="sbtn" href="${NET.faucet}" target="_blank" rel="noopener">Open</a>
  </div>`;

async function render() {
  const bal = wallet.address ? await balanceUSD(wallet.address) : null;
  const btn = !wallet.address
    ? '<button class="sbtn" data-sign>Connect</button>'
    : '<button class="sbtn acc" data-claim>Get 10,000</button>';
  $('#usdList').innerHTML = `<div class="frow">
      <span><b>tUSD</b><small>${wallet.address ? `You have ${num(bal)} tUSD` : 'Test dollars for trading'}</small></span>${btn}
    </div>`;
  const s = document.querySelector('[data-sign]');
  if (s) s.onclick = openConnect;
  const c = document.querySelector('[data-claim]');
  if (c) c.onclick = async () => {
    c.disabled = true;
    const label = c.textContent;
    try {
      await faucet((msg) => (c.textContent = msg.startsWith('Confirm') ? 'Confirm…' : 'Sending…'));
      toast('10,000 tUSD sent', 'ok', gnowebUrl());
    } catch (e) {
      toast(niceError(e), 'err');
    }
    c.textContent = label;
    c.disabled = false;
    render();
  };
}
onWallet(() => render().catch(() => {}));
