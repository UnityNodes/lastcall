// An account's trade history, rebuilt from the desk's chain events. The events
// carry integers at 6 dp; this module turns them into rows for the Portfolio.

const MICRO = 1_000_000;
const SIDE = { L: 'long', S: 'short' };
const CLOSE = { close: 'Close', partial: 'Partial close', stop: 'Stop', liquidate: 'Liquidated', delever: 'Cut to 2×' };
const ORDER = { market: (e) => `${SIDE[e.side]} ${e.ticker}`, limit: (e) => `limit ${SIDE[e.side]} ${e.ticker}`, buy: (e) => `buy s${e.ticker}`, sell: (e) => `sell s${e.ticker}` };
const orderName = (ev) => (ORDER[ev.kind] || (() => ev.ticker))(ev);

const amount = (raw) => Number(raw || 0) / MICRO;
const shares = (raw) => amount(raw).toLocaleString('en-US', { maximumFractionDigits: 3 });
const dollars = (raw) => '$' + amount(raw).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function deskEvents(txs, desk, owner) {
  return (txs || []).flatMap((tx) => (tx.response?.events || [])
    .filter((e) => e?.pkg_path === desk && e.attrs?.some((a) => a.key === 'owner' && a.value === owner))
    .map((e) => ({ height: tx.block_height, type: e.type, ...Object.fromEntries(e.attrs.map((a) => [a.key, a.value])) })));
}

const POSITION_EVENTS = new Set(['PerpOpen', 'PerpClose', 'MarginAdd', 'CloseRequest', 'CloseExpire']);

export function markFinalCuts(events, openIds) {
  const seen = new Set();
  return events.map((ev) => {
    if (!POSITION_EVENTS.has(ev.type) || seen.has(ev.id)) return ev;
    seen.add(ev.id);
    return ev.type === 'PerpClose' && ev.kind === 'delever' && !openIds.has(String(ev.id)) ? { ...ev, final: true } : ev;
  });
}

export function describe(ev) {
  const at = `${shares(ev.size)} @ ${dollars(ev.price)}`;
  switch (ev.type) {
    case 'Buy': return { action: `Buy s${ev.ticker}`, detail: at, usd: -amount(ev.usd) };
    case 'Sell': return { action: `Sell s${ev.ticker}`, detail: at, usd: amount(ev.usd) };
    case 'PerpOpen': return { action: `Open ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: `${at} · margin ${dollars(ev.margin)}`, usd: -amount(ev.margin) };
    case 'PerpClose': if (ev.kind === 'delever' && ev.final) return { action: `Cut and closed ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: at, usd: amount(ev.usd) };
      return { action: `${CLOSE[ev.kind] || 'Close'} ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: ev.kind === 'delever' ? `${at} · ${dollars(ev.usd)} kept as margin` : at, usd: ev.kind === 'delever' ? null : amount(ev.usd) };
    case 'OrderPlace': return { action: `Order #${ev.id}: ${orderName(ev)}`, detail: ev.kind === 'limit' ? `${at} · margin ${dollars(ev.margin)}` : `${shares(ev.size)} · next price, worst ${dollars(ev.price)}`, usd: null };
    case 'OrderFill': return { action: `Order #${ev.id} filled`, detail: ev.position ? `at ${dollars(ev.fill)} · position #${ev.position}` : `at ${dollars(ev.fill)}`, usd: null };
    case 'OrderRefund': return { action: `Order #${ev.id} ${ev.reason === 'cancel' ? 'cancelled' : 'refunded'}`, detail: ev.reason === 'cancel' ? orderName(ev) : `${orderName(ev)} · ${ev.reason}`, usd: null };
    case 'CloseRequest': return { action: `Close requested ${SIDE[ev.side]} ${ev.ticker} #${ev.id}`, detail: `${shares(ev.size)} on the next price`, usd: null };
    case 'CloseExpire': return { action: `Close request expired #${ev.id}`, detail: `${ev.ticker} ${SIDE[ev.side]}`, usd: null };
    case 'MarginAdd': return { action: `Add margin #${ev.id}`, detail: `${ev.ticker} ${SIDE[ev.side]} · margin ${dollars(ev.margin)}`, usd: -amount(ev.usd) };
    case 'PoolDeposit': return { action: 'Pool deposit', detail: `${shares(ev.shares)} shares`, usd: -amount(ev.usd) };
    case 'PoolWithdraw': return { action: 'Pool withdrawal', detail: `${shares(ev.shares)} shares`, usd: amount(ev.usd) };
    default: return { action: ev.type, detail: '', usd: null };
  }
}
