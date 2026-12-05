package lastcall

import (
	"testing"

	"gno.land/p/nt/uassert/v0"
)

func TestTradesWaitForTheNextPrice(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "waiter", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	buy := Buy(cross(cur), "NVDA", 1_000000)
	open := OpenPerp(cross(cur), "NVDA", true, 1_000000, 50_000000)
	uassert.AbortsContains(t, cur, "next price", func() { FillOrder(cross(cur), buy) })
	uassert.AbortsContains(t, cur, "next price", func() { FillOrder(cross(cur), open) })
	uassert.Equal(t, "", ReadyOrders(0, 10))
	next("NVDA", 101_000000)
	uassert.Equal(t, "1;2", ReadyOrders(0, 10))
	uassert.Equal(t, "pending", OrderStatus(open))
	FillOrder(cross(cur), buy)
	pid := FillOrder(cross(cur), open)
	uassert.Equal(t, "filled", OrderStatus(buy))
	uassert.Equal(t, "filled:"+ref(pid), OrderStatus(open))
	uassert.Equal(t, "unknown", OrderStatus(99))
	uassert.Equal(t, int64(1_000000), StockBalance("NVDA", u))
	uassert.True(t, mustPerp(pid).entry >= 101_000000)
}

func TestKnownStalePriceCannotBeTraded(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 100000_000000)
	u := trader(t, "sniper", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	before := BalanceUSD(u)
	order := OpenPerp(cross(cur), "NVDA", true, 10_000000, 100_000000)
	next("NVDA", 101_500000)
	id := FillOrder(cross(cur), order)
	ClosePerp(cross(cur), id)
	next("NVDA", 101_500000)
	FillClose(cross(cur), id)
	if after := BalanceUSD(u); after >= before {
		t.Fatalf("sniping the old quote paid: %d -> %d", before, after)
	}
}

func TestMarketOrderPastItsBandIsRefunded(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "band", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	order := OpenPerp(cross(cur), "NVDA", true, 1_000000, 50_000000)
	buy := Buy(cross(cur), "NVDA", 1_000000)
	next("NVDA", 103_000000)
	uassert.Equal(t, uint64(0), FillOrder(cross(cur), order))
	uassert.Equal(t, "refunded:price moved", OrderStatus(order))
	FillOrder(cross(cur), buy)
	uassert.Equal(t, int64(1000_000000), BalanceUSD(u))
	uassert.Equal(t, int64(0), LockedUSD())
	uassert.Equal(t, 0, OrderCount())
}

func TestUnfilledMarketOrderExpires(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "late", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	order := OpenPerp(cross(cur), "NVDA", false, 1_000000, 50_000000)
	testing.SkipHeights(orderTTL/5 + 1)
	uassert.Equal(t, "1", ReadyOrders(0, 10))
	FillOrder(cross(cur), order)
	uassert.Equal(t, int64(1000_000000), BalanceUSD(u))
}

func TestBuyRefundsTheBand(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "buyer", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	buy := Buy(cross(cur), "NVDA", 2_000000)
	next("NVDA", 100_000000)
	FillOrder(cross(cur), buy)
	uassert.Equal(t, int64(1000_000000-200_600000), BalanceUSD(u))
	uassert.Equal(t, int64(100_000000), AvgEntry("NVDA", u))
}

func TestRefundedSellGetsSharesAndCostBack(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 1000_000000)
	u := trader(t, "seller", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	buy := Buy(cross(cur), "NVDA", 2_000000)
	next("NVDA", 100_000000)
	FillOrder(cross(cur), buy)
	sell := Sell(cross(cur), "NVDA", 1_000000)
	uassert.Equal(t, int64(1_000000), StockBalance("NVDA", u))
	next("NVDA", 90_000000)
	FillOrder(cross(cur), sell)
	uassert.Equal(t, int64(2_000000), StockBalance("NVDA", u))
	uassert.Equal(t, int64(100_000000), AvgEntry("NVDA", u))
}

func TestOnlyAnUnreachedLimitCanBeCancelled(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "canceller", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	market := OpenPerp(cross(cur), "NVDA", true, 1_000000, 50_000000)
	uassert.AbortsContains(t, cur, "next price", func() { CancelOrder(cross(cur), market) })
	limit := PlaceLimit(cross(cur), "NVDA", true, 1_000000, 50_000000, 95_000000)
	next("NVDA", 94_000000)
	uassert.AbortsContains(t, cur, "cannot be cancelled now", func() { CancelOrder(cross(cur), limit) })
	next("NVDA", 99_000000)
	CancelOrder(cross(cur), limit)
}

func TestCloseWaitsForTheNextPrice(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 1000_000000)
	u := trader(t, "closer", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := openFilled(u, "NVDA", true, 2_000000, 50_000000, 100_000000)
	ClosePartial(cross(cur), id, 1_000000)
	uassert.AbortsContains(t, cur, "already waiting", func() { ClosePerp(cross(cur), id) })
	uassert.AbortsContains(t, cur, "next price", func() { FillClose(cross(cur), id) })
	uassert.Equal(t, "", ReadyCloses(0, 10))
	next("NVDA", 110_000000)
	uassert.Equal(t, "1", ReadyCloses(0, 10))
	FillClose(cross(cur), id)
	uassert.Equal(t, int64(1_000000), mustPerp(id).size)
	ClosePerp(cross(cur), id)
	testing.SkipHeights(orderTTL/5 + 1)
	FillClose(cross(cur), id)
	uassert.Equal(t, int64(0), mustPerp(id).closeAt)
}

func TestStopActsOnlyOnALaterPrice(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 1000_000000)
	u := trader(t, "stopper", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := openFilled(u, "NVDA", true, 1_000000, 50_000000, 100_000000)
	SetStops(cross(cur), id, 0, 101_000000)
	quote("NVDA", 102_000000)
	uassert.AbortsContains(t, cur, "after it was set", func() { TriggerStop(cross(cur), id) })
	next("NVDA", 102_000000)
	uassert.AbortsContains(t, cur, "has been reached", func() { SetStops(cross(cur), id, 0, 0) })
	TriggerStop(cross(cur), id)
	uassert.Equal(t, 0, OpenPerpCount())
}

func TestLimitOverTwoXWaitsForAPriceAfterTheOpen(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 100000_000000)
	k := keeper("opener")
	u := trader(t, "gapper", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(k))
	SetMarketOpen(cross(cur), false)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", true, 10_000000, 100_000000, 100_000000)
	next("NVDA", 100_000000)
	uassert.Equal(t, "", ReadyOrders(0, 10))
	testing.SkipHeights(1)
	testing.SetRealm(testing.NewUserRealm(k))
	SetMarketOpen(cross(cur), true)
	uassert.Equal(t, "", ReadyOrders(0, 10))
	testing.SetRealm(testing.NewUserRealm(u))
	uassert.AbortsContains(t, cur, "after the open", func() { FillOrder(cross(cur), id) })
	next("NVDA", 100_000000)
	uassert.Equal(t, "1", ReadyOrders(0, 10))
	p := mustPerp(FillOrder(cross(cur), id))
	if notionalMicroUSD(p.entry, p.size) <= p.margin*closedMaxLeverage {
		t.Fatalf("expected the full leverage after the open")
	}
}

func TestLimitBlockedBySkewIsNotReadyAndCanBeCancelled(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 100000_000000)
	oiLong["NVDA"] = 200_000_000000
	u := trader(t, "skewed", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", true, 1_000000, 100_000000, 100_000000)
	next("NVDA", 100_000000)
	uassert.Equal(t, "", ReadyOrders(0, 10))
	uassert.AbortsContains(t, cur, "skew impact", func() { FillOrder(cross(cur), id) })
	CancelOrder(cross(cur), id)
	uassert.Equal(t, "refunded:cancel", OrderStatus(id))
	uassert.Equal(t, int64(1000_000000), BalanceUSD(u))
}
