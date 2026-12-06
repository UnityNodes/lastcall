export const MARKETS = [
  { ticker: "NVDA", name: "NVIDIA" },
  { ticker: "AAPL", name: "Apple" },
  { ticker: "TSLA", name: "Tesla" },
  { ticker: "MSFT", name: "Microsoft" },
  { ticker: "AMZN", name: "Amazon" },
];
export const symbolOf = (t) => "s" + t;
export const knownTicker = (t) => { const u = String(t || "").toUpperCase(); return MARKETS.some((m) => m.ticker === u) ? u : MARKETS[0].ticker; };
/** A market order, buy or sell fills on the next desk price if it is at most this much worse. */
export const BAND = 0.02;
export const SPOT_FEE = 0.003;
export const MAX_WAITING = 5;

const REFUND_REASONS = [
  [/^expired/, "it expired before a price came"],
  [/^missed the next price/, "it was not filled on the next price, so it was returned in full"],
  [/^price moved/, `the next price moved more than ${BAND * 100}% against it`],
  [/^reserve/, "the desk reserve could not cover it"],
  [/open-interest/, "that side of the market is at its open-interest cap"],
  [/skew impact/, "skew impact would have filled it past its limit"],
  [/size below minimum/, "the size after skew impact fell below the minimum"],
  [/other side/, "this account holds the other side of that market"],
];
export function refundReason(status) {
  const m = String(status || "").match(/^refunded:(.*)$/);
  if (!m || m[1] === "cancel") return null;
  const hit = REFUND_REASONS.find(([re]) => re.test(m[1]));
  return hit ? hit[1] : m[1];
}

