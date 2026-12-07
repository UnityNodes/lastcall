// An account's trade history, rebuilt from the desk's chain events. The events
// carry integers at 6 dp; this module turns them into rows for the Portfolio.

const MICRO = 1_000_000;
const SIDE = { L: 'long', S: 'short' };
const CLOSE = { close: 'Close', partial: 'Partial close', stop: 'Stop', liquidate: 'Liquidated', delever: 'Cut to 2×', cutclose: 'Cut and closed' };
const ORDER = { market: (e) => `${SIDE[e.side]} ${e.ticker}`, limit: (e) => `limit ${SIDE[e.side]} ${e.ticker}`, buy: (e) => `buy s${e.ticker}`, sell: (e) => `sell s${e.ticker}` };
const LAPSE = { expired: 'expired', 'missed the next price': 'lapsed', cut: 'dropped' };
const LAPSE_WHY = { 'missed the next price': 'not filled on the next price, ask again', cut: 'the position was cut at the close' };
const orderName = (ev) => (ORDER[ev.kind] || (() => ev.ticker))(ev);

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
    case 'PerpOpen': return { action: `Open ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: `${at} · margin ${dollars(ev.margin)}${ev.fee ? ` · fee ${dollars(ev.fee)}` : ''}`, usd: -(amount(ev.margin) + amount(ev.fee)) };
    case 'PerpClose': return { action: `${CLOSE[ev.kind] || 'Close'} ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: ev.kind === 'delever' ? `${at} · ${dollars(ev.usd)} kept as margin` : at, usd: ev.kind === 'delever' ? null : amount(ev.usd) };
    case 'OrderPlace': return { action: `Order #${ev.id}: ${orderName(ev)}`, detail: ev.kind === 'limit' ? `${at} · margin ${dollars(ev.margin)}` : `${shares(ev.size)} · next price, worst ${dollars(ev.price)}`, usd: null };
    case 'OrderFill': return { action: `Order #${ev.id} filled`, detail: ev.position ? `at ${dollars(ev.fill)} · position #${ev.position}` : `at ${dollars(ev.fill)}`, usd: null };
    case 'OrderRefund': return { action: `Order #${ev.id} ${ev.reason === 'cancel' ? 'cancelled' : 'refunded'}`, detail: ev.reason === 'cancel' ? orderName(ev) : `${orderName(ev)} · ${ev.reason}`, usd: null };
    case 'CloseRequest': return { action: `Close requested ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: `${shares(ev.size)} on the next price`, usd: null };
    case 'CloseExpire': return { action: `Close request ${LAPSE[ev.reason] ?? 'expired'} #${ev.id}`, detail: `${ev.ticker} ${SIDE[ev.side]}${LAPSE_WHY[ev.reason] ? ` · ${LAPSE_WHY[ev.reason]}` : ''}`, usd: null };
    case 'MarginAdd': return { action: `Add margin #${ev.id}`, detail: `${ev.ticker} ${SIDE[ev.side]} · margin ${dollars(ev.margin)}`, usd: -amount(ev.usd) };
    case 'PoolDeposit': return { action: 'Pool deposit', detail: `${shares(ev.shares)} shares`, usd: -amount(ev.usd) };
    case 'PoolWithdraw': return { action: 'Pool withdrawal', detail: `${shares(ev.shares)} shares`, usd: amount(ev.usd) };
    default: return { action: ev.type, detail: '', usd: null };
  }
}

export function perpOutcome(events, id) {
  const of = (type) => (events || []).find((e) => e.type === type && Number(e.id) === Number(id));
  const open = of('PerpOpen'), close = of('PerpClose');
  if (!open || !close) return null;
  const margin = amount(open.margin), payout = amount(close.usd);
  return { entry: amount(open.price), exit: amount(close.price), margin, payout, result: payout - margin - amount(open.fee) };
}
