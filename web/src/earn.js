import { wallet, onWallet, pool, poolOf, balanceUSD, poolDeposit, poolWithdraw, niceError, gnowebUrl } from './lib/chain.js';
import { mountHeader, toast, openConnect } from './lib/header.js';

mountHeader('Earn');
const $ = (s) => document.querySelector(s);
const money = (x) => x == null ? '—' : '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (x, d = 2) => Number(x).toLocaleString('en-US', { maximumFractionDigits: d });

const st = { tab: 'deposit', pool: null, me: null, bal: 0, busy: false };

function maxFor() {
  return st.tab === 'deposit' ? st.bal : (st.me ? st.me.pay : 0);
}

function renderStats() {
  const p = st.pool;
  const rows = p ? [
    ['Pool TVL', money(p.tvl), 'tUSD'],
    ['Share price', money(p.sharePrice), 'per share'],
    ['Fees earned', money(p.fees), 'all-time'],
    ['Desk reserve', money(p.reserve), 'tUSD'],
  ] : [];
  $('#estats').innerHTML = rows.map(([k, v, u]) =>
    `<div class="estat"><span class="lb">${k}</span><span class="vl">${v}<small>${u}</small></span></div>`).join('');
}

function renderActions() {
  // tabs
  document.querySelectorAll('#etabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === st.tab));
  // balance / position hint
  $('#eBal').textContent = wallet.address
    ? (st.tab === 'deposit' ? `${num(st.bal)} tUSD free` : `${money(st.me ? st.me.value : 0)} deposited`)
    : '';

  // position + preview rows
  const amt = parseFloat($('#eAmt').value) || 0;
  const p = st.pool, me = st.me;
  const rows = [];
  if (me && me.value > 0) rows.push(['Your position', `${money(me.value)}`]);
  const short = me && me.value > 0 && me.pay < me.value - 0.005;
  if (st.tab === 'withdraw' && short) rows.push(['Withdrawing all pays now', money(me.pay)]);
  if (st.tab === 'deposit' && amt > 0 && p) {
    rows.push(['You deposit', `${num(amt)} tUSD`]);
    rows.push(['Shares minted', num(amt / p.sharePrice, 4)]);
  }
  if (st.tab === 'withdraw' && amt > 0 && me && me.pay > 0) {
    const frac = Math.min(1, amt / me.pay);
    rows.push(['You receive', money(Math.min(amt, me.pay))]);
    rows.push(['Shares burned', num(me.shares * frac / 1e6, 4)]);
  }
  $('#erows').innerHTML = rows.map(([k, v]) => `<div class="erow"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('')
    + (st.tab === 'withdraw' && short ? `<p class="enote">Open trader profit and the spot shares people hold are paid from the reserve first, and what is left covers ${Math.round((me.pay / me.value) * 100)}% of the pool right now. Every depositor who leaves now gets that same share; what you leave behind stays with the depositors who wait, and comes back as the reserve refills.</p>` : '');

  // CTA
  const cta = $('#eCta');
  if (!wallet.address) { cta.textContent = 'Connect wallet'; cta.disabled = false; return; }
  const max = maxFor();
  const label = st.tab === 'deposit' ? 'Deposit' : 'Withdraw';
  cta.textContent = st.busy ? '…' : label;
  cta.disabled = st.busy || !(amt > 0) || amt > max + 1e-9;
}

async function refresh() {
  st.pool = await pool().catch(() => null);
  if (wallet.address) {
    [st.bal, st.me] = await Promise.all([
      balanceUSD(wallet.address).catch(() => 0),
      poolOf(wallet.address).catch(() => ({ shares: 0, value: 0, pay: 0 })),
    ]);
  } else { st.bal = 0; st.me = null; }
  renderStats();
  renderActions();
}

// --- events ---
$('#etabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-t]'); if (!b) return;
  st.tab = b.dataset.t; $('#eAmt').value = ''; renderActions();
});
$('#eticks').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-pc]'); if (!b) return;
  const max = maxFor();
  $('#eAmt').value = (Math.floor(max * parseFloat(b.dataset.pc) * 100) / 100).toFixed(2);
  renderActions();
});
$('#eAmt').addEventListener('input', renderActions);

$('#eCta').addEventListener('click', async () => {
  if (!wallet.address) { openConnect(); return; }
  const amt = parseFloat($('#eAmt').value) || 0;
  if (!(amt > 0)) return;
  st.busy = true; renderActions();
  try {
    if (st.tab === 'deposit') {
      await poolDeposit(amt, (m) => (st.busy = true));
      toast('Deposited to the pool', 'ok', gnowebUrl());
    } else {
      // convert the requested tUSD to shares to burn, capped at the full position
      const me = st.me || { shares: 0, value: 0, pay: 0 };
      const all = amt >= Math.floor(me.pay * 100) / 100;
      const shares = all ? me.shares : Math.floor(me.shares * amt / me.pay);
      await poolWithdraw(shares, (all ? me.pay : amt) * 0.99);
      toast('Withdrawn from the pool', 'ok', gnowebUrl());
    }
    $('#eAmt').value = '';
  } catch (e) {
    toast(niceError(e), 'err');
  }
  st.busy = false;
  await refresh();
});

onWallet(() => refresh().catch(() => {}));
refresh().catch(() => {});
setInterval(() => refresh().catch(() => {}), 20000);
