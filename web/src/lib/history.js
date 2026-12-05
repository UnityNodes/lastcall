// An account's trade history, rebuilt from the desk's chain events. The events
// carry integers at 6 dp; this module turns them into rows for the Portfolio.

const MICRO = 1_000_000;
const SIDE = { L: 'long', S: 'short' };
const CLOSE = { close: 'Close', partial: 'Partial close', stop: 'Stop', liquidate: 'Liquidated' };

const amount = (raw) => Number(raw || 0) / MICRO;
const shares = (raw) => amount(raw).toLocaleString('en-US', { maximumFractionDigits: 3 });
const dollars = (raw) => '$' + amount(raw).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function deskEvents(txs, desk, owner) {
  return (txs || []).flatMap((tx) => (tx.response?.events || [])
    .filter((e) => e?.pkg_path === desk && e.attrs?.some((a) => a.key === 'owner' && a.value === owner))
    .map((e) => ({ height: tx.block_height, type: e.type, ...Object.fromEntries(e.attrs.map((a) => [a.key, a.value])) })));
}

export function describe(ev) {
  const at = `${shares(ev.size)} @ ${dollars(ev.price)}`;
  switch (ev.type) {
    case 'Buy': return { action: `Buy s${ev.ticker}`, detail: at, usd: -amount(ev.usd) };
    case 'Sell': return { action: `Sell s${ev.ticker}`, detail: at, usd: amount(ev.usd) };
    case 'PerpOpen': return { action: `Open ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: `${at} · margin ${dollars(ev.margin)}`, usd: -amount(ev.margin) };
    case 'PerpClose': return { action: `${CLOSE[ev.kind] || 'Close'} ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: at, usd: amount(ev.usd) };
    case 'LimitPlace': return { action: `Limit ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: `${at} · margin ${dollars(ev.margin)}`, usd: null };
    case 'LimitCancel': return { action: `Cancel limit #${ev.id}`, detail: `${ev.ticker} ${SIDE[ev.side]}`, usd: null };
    case 'LimitFill': return { action: `Limit #${ev.id} filled`, detail: `position #${ev.position}`, usd: null };
    case 'PoolDeposit': return { action: 'Pool deposit', detail: `${shares(ev.shares)} shares`, usd: -amount(ev.usd) };
    case 'PoolWithdraw': return { action: 'Pool withdrawal', detail: `${shares(ev.shares)} shares`, usd: amount(ev.usd) };
    default: return { action: ev.type, detail: '', usd: null };
  }
}
