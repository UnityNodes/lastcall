// Gno chain layer for LastCall: reads straight from the Onyx RPC (CORS is open,
// no server needed) and writes through the Adena wallet. One desk realm is the
// whole backend — no EVM, no desk server.

import { deskEvents } from "./history.js";

export const NET = {
  rpcs: (import.meta.env.VITE_RPCS || "https://rpc.onyx.testnets.gno.land,https://onyx.rpc.onbloc.xyz,https://gno-onyx-rpc.bonynode.online").split(",").map((r) => r.trim()).filter(Boolean),
  chainId: "onyx-1",
  desk: "gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v10",
  indexer: import.meta.env.VITE_INDEXER || "https://indexer.onyx.testnets.gno.land/graphql/query",
  gnoweb: "https://onyx.testnets.gno.land",
  faucet: "https://faucet.gno.land",
  name: "Onyx testnet",
};
import { MARKETS, symbolOf, knownTicker, BAND, SPOT_FEE, MAX_WAITING, refundReason } from "./markets.js";
import { nextRpcHealth, remoteOrder } from './rpchealth.js';
export { MARKETS, symbolOf, knownTicker, BAND, SPOT_FEE, MAX_WAITING, refundReason };
const MICRO = 1_000_000;
const GAS = { wanted: 40_000_000, fee: 48_000 };

const microUp = (usd) => String(Math.ceil(Math.round(usd * MICRO * 1000) / 1000));

/* ---------------- RPC reads ---------------- */
const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
const unb64 = (s) => decodeURIComponent(escape(atob(s)));

const RPC_TIMEOUT_MS = 12000;
const PREFER_FIRST_AFTER_MS = 300_000;
let rpcAt = 0, rpcSwitchedAt = 0;
let rpcHealth = { fails: 0, down: false };
const rpcListeners = new Set();
export const onRpcHealth = (fn) => { rpcListeners.add(fn); fn(rpcHealth); return () => rpcListeners.delete(fn); };
function noteRpc(ok) {
  const next = nextRpcHealth(rpcHealth, ok);
  const changed = next.down !== rpcHealth.down;
  rpcHealth = next;
  if (changed) rpcListeners.forEach((fn) => fn(rpcHealth));
}

async function abci(path, data) {
  const body = { jsonrpc: "2.0", id: "1", method: "abci_query",
    params: { path, data: b64(data), height: "0", prove: false } };
  let j = null, lastErr = null, failed = false;
  for (const i of remoteOrder(NET.rpcs.length, rpcAt, rpcSwitchedAt, Date.now(), PREFER_FIRST_AFTER_MS)) {
    try {
      const r = await fetch(NET.rpcs[i], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(RPC_TIMEOUT_MS) });
      const got = await r.json();
      if (!got?.result?.response) throw new Error("rpc: no response");
      if (i !== rpcAt || failed) { rpcAt = i; rpcSwitchedAt = Date.now(); }
      j = got;
      break;
    } catch (e) { lastErr = e; failed = true; }
  }
  noteRpc(!!j);
  if (!j) throw lastErr;
  const resp = j.result.response;
  const rb = resp?.ResponseBase;
  if (!rb) throw new Error("rpc: no response");
  if (rb.Error) throw new Error(rb.Log || "query error");
  return rb.Data ? unb64(rb.Data) : "";
}
// a realm panic comes back as an error log, not Data — surface it as null upstream
const safe = (p) => p.then((v) => v).catch(() => null);

const qeval = (expr) => abci("vm/qeval", NET.desk + "." + expr);
const firstInt = (s) => { const m = (s || "").match(/-?\d+/); return m ? Number(m[0]) : null; };

/** Reference price in USD for a ticker, or null if unpriced. */
async function priceOf(ticker) {
  const s = await safe(qeval(`GetPrice("${ticker}")`));
  const n = firstInt(s);
  return n == null ? null : n / MICRO;
}

/** Every market with its live reference price and outstanding supply (shares). */
export async function markets() {
  return Promise.all(MARKETS.map(async (m) => {
    const [px, sup, call] = await Promise.all([
      safe(qeval(`GetPrice("${m.ticker}")`)),
      safe(qeval(`StockSupply("${m.ticker}")`)),
      safe(qeval(`LastCallAt("${m.ticker}")`)),
    ]);
    const p = firstInt(px);
    return { ...m, symbol: symbolOf(m.ticker), ref: p == null ? null : p / MICRO, lastCallAt: firstInt(call) || 0, supply: (firstInt(sup) || 0) / MICRO };
  }));
}

export async function balanceUSD(addr) { return (firstInt(await safe(qeval(`BalanceUSD("${addr}")`))) || 0) / MICRO; }
export async function stockBalance(ticker, addr) { return (firstInt(await safe(qeval(`StockBalance("${ticker}","${addr}")`))) || 0) / MICRO; }
export async function reserveUSD() { return (firstInt(await safe(qeval("DeskReserveUSD()"))) || 0) / MICRO; }

/** The part of the reserve not owed back as margin or escrow, or null if unread. */
export async function freeReserveUSD() {
  try {
    const [all, locked] = await Promise.all([qeval("DeskReserveUSD()"), qeval("LockedUSD()")]);
    return Math.max(0, (firstInt(all) - firstInt(locked)) / MICRO);
  } catch { return null; }
}

/** Open positions (shares held) for an address, priced at the desk. */
export async function positions(addr) {
  const out = [];
  for (const m of MARKETS) {
    const sh = await stockBalance(m.ticker, addr);
    if (sh > 0) {
      const ref = await priceOf(m.ticker);
      out.push({ ticker: m.ticker, symbol: symbolOf(m.ticker), name: m.name, shares: sh, ref, value: ref == null ? null : ref * sh });
    }
  }
  return out;
}

/** Desk quote: tUSD cost to buy / proceeds to sell `shares` of a ticker. */
export async function quote(side, ticker, shares) {
  const units = Math.round(shares * MICRO);
  const fn = side === "sell" ? "QuoteSell" : "QuoteBuy";
  const n = firstInt(await safe(qeval(`${fn}("${ticker}",${units})`)));
  return n == null ? null : n / MICRO;
}

/* ---------------- Adena wallet ---------------- */
const listeners = new Set();
export const wallet = { address: null };
export const onWallet = (fn) => { listeners.add(fn); fn(wallet); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((f) => f(wallet));

// gno.land wallets share ONE injected provider API: Adena defines `window.adena`,
// and other Gno wallets (e.g. the open-source gno-mobile-wallet) implement the same
// interface, so a single integration connects to any of them. These are the wallets
// we point people at when none is installed.
export const WALLETS = [
  { name: "Adena", url: "https://www.adena.app/", note: "browser extension" },
  { name: "Gno Mobile Wallet", url: "https://github.com/sunny-0x42/gno-mobile-wallet", note: "mobile + web" },
];
const provider = () => (typeof window !== "undefined" ? window.adena : null);
export function hasWallet() { return !!provider(); }
// some wallets inject their provider asynchronously after load; wait briefly
async function waitForWallet(ms = 800) {
  if (provider()) return provider();
  return new Promise((res) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (provider() || Date.now() - t0 > ms) { clearInterval(iv); res(provider()); }
    }, 60);
  });
}

export async function connect() {
  const p = await waitForWallet();
  if (!p) throw new Error("No Gno wallet detected. Install one, then reload.");
  await p.AddEstablish("LastCall");
  const acc = await p.GetAccount();
  const addr = acc?.data?.address;
  if (!addr) throw new Error("No account from the wallet");
  wallet.address = addr;
  try { localStorage.setItem("lastcall.gno", "1"); } catch {}
  emit();
  return addr;
}
export function disconnect() {
  wallet.address = null;
  try { localStorage.removeItem("lastcall.gno"); } catch {}
  emit();
}
// silent reconnect if the user linked a wallet before (wait for async injection)
(async () => {
  try { if (localStorage.getItem("lastcall.gno") !== "1") return; } catch { return; }
  const p = await waitForWallet(1500);
  if (!p) return;
  try {
    const acc = await p.GetAccount();
    if (acc?.data?.address) { wallet.address = acc.data.address; emit(); }
  } catch {}
})();

/** Call a desk function through the connected Gno wallet (signs + broadcasts). args: string[]. */
export async function call(func, args, onStep) {
  if (!wallet.address) throw new Error("Connect your wallet first");
  const p = provider();
  if (!p) throw new Error("No Gno wallet detected");
  onStep?.("Confirm in your wallet…");
  const res = await p.DoContract({
    messages: [{ type: "/vm.m_call", value: {
      caller: wallet.address, send: "", pkg_path: NET.desk, func, args,
    }}],
    gasFee: GAS.fee, gasWanted: GAS.wanted,
  });
  const status = res?.status || res?.data?.status;
  if (status && status !== "success") throw new Error(res?.message || "Transaction failed");
  return res?.data?.hash || res?.data?.tx_hash || null;
}

/** Spot buy: locks the cost at up to BAND above the price now and fills on the next price. */
export const buy = (ticker, shares, onStep) => call("Buy", [ticker, String(Math.round(shares * MICRO))], onStep);
export const sell = (ticker, shares, onStep) => call("Sell", [ticker, String(Math.round(shares * MICRO))], onStep);
export const faucet = (onStep) => call("FaucetUSD", [], onStep);

/* ---------------- perps ---------------- */
// Desk-counterparty perps: isolated margin in tUSD, mark = reference price, no funding.
export const PERP = { feeBps: 10, feeRate: 0.001, maxLeverage: 10, maintRate: 0.1, closedLeverage: 2 };

// qeval returns strings wrapped as (" ... " string); pull the quoted payload out.
const unquote = (s) => { const m = (s || "").match(/"([\s\S]*)"/); return m ? m[1] : ""; };

/** Open perp positions for an address, priced live at the desk. Throws when the read fails. */
export async function readPerps(addr) {
  const str = unquote(await qeval(`PerpsOf("${addr}")`));
  if (!str) return [];
  return str.split(";").map((line) => {
    const [id, ticker, side, size, entry, margin, mark, pnl, liq, sl, tp, closing, net, waitsOpen] = line.split(",");
    const m = MARKETS.find((x) => x.ticker === ticker);
    return {
      id: Number(id), ticker, name: m ? m.name : ticker, symbol: symbolOf(ticker),
      isLong: side === "L",
      shares: Number(size) / MICRO,
      entry: Number(entry) / MICRO,
      margin: Number(margin) / MICRO,
      mark: Number(mark) / MICRO,
      pnl: Number(pnl) / MICRO,
      liq: Number(liq) / MICRO,
      stopLoss: Number(sl || 0) / MICRO,     // 0 = unset
      takeProfit: Number(tp || 0) / MICRO,   // 0 = unset
      closing: Number(closing || 0) / MICRO, // size of a close waiting for the next price
      net: Number(net || 0) / MICRO,
      waitsOpen: waitsOpen === "1",
    };
  });
}

/** Like readPerps, but a failed read shows as no positions. */
export const perps = (addr) => readPerps(addr).catch(() => []);

/** Set/update/clear a position's stop-loss and take-profit (USD/share; 0 clears). */
export const setStops = (id, slUsd, tpUsd, onStep) =>
  call("SetStops", [String(id), String(Math.round((slUsd || 0) * MICRO)), String(Math.round((tpUsd || 0) * MICRO))], onStep);

/** The caller's average spot entry price for a ticker (USD/share), or 0 if none held. */
export async function avgEntry(ticker, addr) {
  const n = firstInt(await safe(qeval(`AvgEntry("${ticker}","${addr}")`)));
  return n == null ? 0 : n / MICRO;
}

/** Open a long/short perp: `shares` stock units backed by `marginUsd` tUSD. */
export const openPerp = (ticker, isLong, shares, marginUsd, onStep) =>
  call("OpenPerp", [ticker, isLong ? "true" : "false", String(Math.round(shares * MICRO)), microUp(marginUsd)], onStep);
export const closePerp = (id, onStep) => call("ClosePerp", [String(id)], onStep);
export const closePerpPart = (id, shares, onStep) => call("ClosePartial", [String(id), String(Math.round(shares * MICRO))], onStep);
export const addMargin = (id, usd, onStep) => call("AddMargin", [String(id), microUp(usd)], onStep);

/* ---------------- orders ---------------- */
// Every trade is an order that fills on the first desk price observed after it.
// A limit waits for its price (long: at/below, short: at/above) and can be cancelled.
export const placeLimit = (ticker, isLong, shares, marginUsd, limitPrice, onStep) =>
  call("PlaceLimit", [ticker, isLong ? "true" : "false", String(Math.round(shares * MICRO)), microUp(marginUsd), String(Math.round(limitPrice * MICRO))], onStep);
export const cancelOrder = (id, onStep) => call("CancelOrder", [String(id)], onStep);
/** Pending orders for an address: market and limit perps, spot buys and sells. Throws when the read fails. */
export async function readOrders(addr) {
  const str = unquote(await qeval(`OrdersOf("${addr}")`));
  if (!str) return [];
  return str.split(";").map((line) => {
    const [id, kind, ticker, side, size, margin, limit, mark, placedAt, fee] = line.split(",");
    const m = MARKETS.find((x) => x.ticker === ticker);
    return {
      id: Number(id), kind, ticker, name: m ? m.name : ticker, symbol: symbolOf(ticker),
      isLong: side === "L", shares: Number(size) / MICRO, margin: Number(margin) / MICRO,
      limit: Number(limit) / MICRO, mark: Number(mark) / MICRO, placedAt: Number(placedAt), fee: Number(fee || 0) / MICRO,
    };
  });
}
export const ordersOf = (addr) => readOrders(addr).catch(() => []);
/** "pending", "filled", "filled:<position id>", "refunded:<reason>" or "unknown". */
export async function orderStatus(id) {
  return unquote(await qeval(`OrderStatus(${Number(id)})`)) || "unknown";
}

/** Whether a quorum of price updaters say the US market is open. While it is closed new perps are capped at 2× and positions above 2× are cut to it. */
export async function marketOpen() {
  const s = await qeval("IsMarketOpen()");
  return /\btrue\b/.test(s);
}

/** The desk's admin, price updaters (and how many must agree) and reserve account, read from the realm. */
export async function deskKeys() {
  const addrs = async (fn) => (await qeval(`${fn}()`)).match(/g1[0-9a-z]{38}/g) || [];
  const [[admin], updaters, [reserve], quorum] = await Promise.all([addrs("Admin"), addrs("Updaters"), addrs("DeskAddress"), qeval("Quorum()").then(firstInt)]);
  return { admin: admin || null, updaters, quorum, reserve: reserve || null };
}

/** Open-interest state for a market: long/short notional (tUSD), per-side cap, max leverage. */
export async function oi(ticker) {
  const s = unquote(await safe(qeval(`OIOf("${ticker}")`)));
  const [long, short, cap, maxLev] = (s || "0,0,0,0").split(",").map((x) => Number(x) || 0);
  return { long: long / MICRO, short: short / MICRO, cap: cap / MICRO, maxLev: maxLev || PERP.maxLeverage };
}

/** One account's open interest in a market: long/short notional and the per-account cap per side (tUSD). */
export async function accountOI(ticker, addr) {
  const s = unquote(await safe(qeval(`AccountOIOf("${addr}","${ticker}")`)));
  const [long, short, cap] = (s || "0,0,0").split(",").map((x) => Number(x) || 0);
  return { long: long / MICRO, short: short / MICRO, cap: cap / MICRO };
}

/** While the US market is closed, new perps are capped per account and per side: what is taken of each (tUSD). */
export async function closedCaps(ticker, addr) {
  const who = addr || NET.desk.split("/")[2];
  const s = unquote(await safe(qeval(`ClosedCapsOf("${who}","${ticker}")`)));
  const [closed, acctLong, acctShort, acctCap, sideLong, sideShort, sideCap] = (s || "0,0,0,0,0,0,0").split(",").map((x) => Number(x) || 0);
  return { closed: closed === 1, acct: { long: acctLong / MICRO, short: acctShort / MICRO, cap: acctCap / MICRO }, side: { long: sideLong / MICRO, short: sideShort / MICRO, cap: sideCap / MICRO } };
}

/* ---------------- history (indexer) ---------------- */
async function gql(query, variables) {
  const r = await fetch(NET.indexer, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, variables }) });
  if (!r.ok) throw new Error(`indexer ${r.status}`);
  const j = await r.json();
  if (j.errors?.length) throw new Error(j.errors[0].message);
  return j.data;
}

const HISTORY_QUERY = `query($desk: String!, $owner: String!, $limit: Int!) {
  getTransactions(
    where: { success: { eq: true }, response: { events: { GnoEvent: { pkg_path: { eq: $desk }, attrs: { key: { eq: "owner" }, value: { eq: $owner } } } } } }
    order: { heightAndIndex: DESC }, limit: $limit
  ) { block_height response { events { ... on GnoEvent { type pkg_path attrs { key value } } } } }
}`;

/** The newest desk events of an address, each with its block time. Throws when the indexer is unreachable. */
export async function history(addr, limit = 40) {
  const { getTransactions } = await gql(HISTORY_QUERY, { desk: NET.desk, owner: addr, limit });
  const events = deskEvents(getTransactions, NET.desk, addr);
  const heights = [...new Set(events.map((e) => e.height))];
  if (!heights.length) return [];
  const { getBlocks } = await gql(`query($w: FilterBlock!, $n: Int!) { getBlocks(where: $w, limit: $n) { height time } }`,
    { w: { _or: heights.map((h) => ({ height: { eq: h } })) }, n: heights.length });
  const timeAt = new Map((getBlocks || []).map((b) => [b.height, b.time]));
  return events.map((e) => ({ ...e, time: timeAt.get(e.height) || null }));
}

/* ---------------- liquidity pool (Earn) ---------------- */
// Deposit tUSD to back the desk; earn its spot + perp fees pro-rata. Share-based
// like an ERC-4626 vault: share price (tUSD/share) rises as fees accrue.
export async function pool() {
  const info = unquote(await safe(qeval("PoolInfo()")));
  const [shares, assets, fees, reserve] = (info || "0,0,0,0").split(",").map((x) => Number(x) || 0);
  const sp = firstInt(await safe(qeval("PoolSharePrice()")));
  return {
    shares,                                          // total shares outstanding (raw)
    tvl: assets / MICRO,                             // tUSD in the pool
    fees: fees / MICRO,                              // cumulative fees routed to LPs
    reserve: reserve / MICRO,                        // desk reserve (tUSD)
    sharePrice: (sp == null ? MICRO : sp) / MICRO,   // tUSD per share
  };
}
/** One depositor's pool position: raw shares, their tUSD value, and what withdrawing all of it pays now. */
export async function poolOf(addr) {
  const [s, w] = await Promise.all([safe(qeval(`PoolOf("${addr}")`)), safe(qeval(`PoolWithdrawableOf("${addr}")`))]);
  const [shares, assets] = (unquote(s) || "0,0").split(",").map((x) => Number(x) || 0);
  const pay = firstInt(w);
  return { shares, value: assets / MICRO, pay: (pay == null ? assets : pay) / MICRO };
}
export const poolDeposit = (amountUsd, onStep) => call("PoolDeposit", [String(Math.round(amountUsd * MICRO))], onStep);
export const poolWithdraw = (shares, minUsd, onStep) => call("PoolWithdraw", [String(Math.round(shares)), String(Math.max(0, Math.floor(minUsd * MICRO)))], onStep);

export const gnowebUrl = (path = "") => `${NET.gnoweb}/${NET.desk.replace("gno.land/", "")}${path ? ":" + path : ""}`;
export const niceError = (e) => {
  const m = e?.message || String(e);
  if (/rejected|denied|cancel/i.test(m)) return "You cancelled in Adena";
  if (/stale|last call/i.test(m)) return "Last call has passed: the price feed is quiet, trading resumes with the next quote";
  if (/already waiting/i.test(m)) return "A close for this position is already waiting for the next price";
  if (/cannot be cancelled now/i.test(m)) return "This order fills at the current price, it cannot be cancelled now";
  if (/fills or is refunded/i.test(m)) return "Market orders fill or are refunded on the next price";
  if (/has been reached/i.test(m)) return "Your stop has been reached and closes at this price";
  if (/open at the US close/i.test(m)) return "This position was open at the US close: it closes on the first price after the open";
  if (/waits for the first price after the open/i.test(m)) return "A stop set after the close on this position waits for the first price after the open";
  if (/spot trades while/i.test(m)) return "The US market is closed: spot trades in US hours, perps trade at up to 2×";
  if (/market is open/i.test(m)) return "The market is open, positions are only cut while it is closed";
  if (/no price/i.test(m)) return "No price for this market yet";
  if (/cannot cover/i.test(m)) return "The desk reserve cannot cover this sale right now";
  if (/backing open positions/i.test(m)) return "That part of the reserve is backing open positions, withdraw less";
  if (/pay this stop in full/i.test(m)) return "The desk reserve cannot pay this stop in full right now";
  if (/under water/i.test(m)) return "The pool is under water, deposits are paused";
  if (/0\.1 share/i.test(m)) return "Keep at least 0.1 pool share, or withdraw everything";
  if (/InsufficientBalance|insufficient/i.test(m)) return "Not enough balance";
  const line = m.split("\n")[0].replace(/^.*?\b(desk|pool): /, "").slice(0, 160);
  return line.charAt(0).toUpperCase() + line.slice(1);
};
