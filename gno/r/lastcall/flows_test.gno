package lastcall

import (
	"strconv"
	"testing"
	"time"

	"gno.land/p/nt/avl/v0"
	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

func reset() {
	poolShares, poolAssets, poolFeesAll = 0, 0, 0
	poolBals = map[address]int64{}
	perps, limits = avl.NewTree(), avl.NewTree()
	ownerPerps, ownerLimits = avl.NewTree(), avl.NewTree()
	pendingFees, streamAt, streamEnd, lockedUSD = 0, 0, 0, 0
	if held := usd.BalanceOf(deskAddr); held > 0 {
		usdLedger.Burn(deskAddr, held)
	}
	spotCost = map[costKey]int64{}
	oiLong, oiShort = map[string]int64{}, map[string]int64{}
	prices = map[string]Price{}
	marketOpen = true
}

func quote(ticker string, value int64) {
	prices[ticker] = Price{Value: value, ObservedAt: time.Now().Unix()}
}

func trader(t *testing.T, name string, usdAmt int64) address {
	a := testutils.TestAddress(name)
	if err := usdLedger.Mint(a, usdAmt); err != nil {
		t.Fatal(err.Error())
	}
	return a
}

func TestLargeDepositMintsExactShares(cur realm, t *testing.T) {
	reset()
	poolShares, poolAssets = 2233_000000, 2234_085034
	usdLedger.Mint(deskAddr, poolAssets)
	lp := trader(t, "big-lp", 50000_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	got := PoolDeposit(cross(cur), 5000_000000)
	if got != 4997_571636 {
		t.Fatalf("shares: got %d want 4997571636", got)
	}
	paid := PoolWithdraw(cross(cur), got)
	if paid > 5000_000000 || paid < 4999_999998 {
		t.Fatalf("round trip paid %d", paid)
	}
}

func TestLargePositionSettlesWithoutWrap(t *testing.T) {
	reset()
	p := &perp{isLong: true, size: 1000_000000, entry: 190_000000, margin: 19000_000000, openTime: 100}
	payout, fee, hold, slice := sliceSettle(p, p.size, 190_000000, 100)
	if slice != 19000_000000 || fee != 190_000000 || hold != 0 || payout != 18810_000000 {
		t.Fatalf("payout %d fee %d hold %d slice %d", payout, fee, hold, slice)
	}
}

func TestLargeSpotPositionKeepsAverageEntry(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 190_000000)
	u := trader(t, "whale", 200000_000000)
	usdLedger.Mint(deskAddr, 1000000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	Buy(cross(cur), "NVDA", 800_000000)
	Sell(cross(cur), "NVDA", 400_000000)
	if got := AvgEntry("NVDA", u); got != 190_000000 {
		t.Fatalf("avg entry after half sell: got %d", got)
	}
}

func TestStalePriceBlocksValueMoves(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 190_000000)
	u := trader(t, "stale", 5000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	Buy(cross(cur), "NVDA", 2_000000)
	id := OpenPerp(cross(cur), "NVDA", true, 1_000000, 100_000000)
	testing.SkipHeights(maxPriceAge/5 + 10)
	if IsFresh("NVDA") {
		t.Fatalf("price should be stale")
	}
	uassert.AbortsContains(t, cur, "stale", func() { Buy(cross(cur), "NVDA", 1_000000) })
	uassert.AbortsContains(t, cur, "stale", func() { Sell(cross(cur), "NVDA", 1_000000) })
	uassert.AbortsContains(t, cur, "stale", func() { OpenPerp(cross(cur), "NVDA", true, 1_000000, 100_000000) })
	uassert.AbortsContains(t, cur, "stale", func() { ClosePerp(cross(cur), id) })
	uassert.AbortsContains(t, cur, "stale", func() { ClosePartial(cross(cur), id, 500000) })
}

func TestSetPricesRejectsBadQuotes(cur realm, t *testing.T) {
	reset()
	updater = testutils.TestAddress("keeper")
	testing.SetRealm(testing.NewUserRealm(updater))
	now := time.Now().Unix()
	SetPrices(cross(cur), "NVDA:190000000", now)
	uassert.AbortsContains(t, cur, "older", func() { SetPrices(cross(cur), "NVDA:190000000", now-1) })
	uassert.AbortsContains(t, cur, "future", func() { SetPrices(cross(cur), "NVDA:190000000", now+3600) })
	uassert.AbortsContains(t, cur, "range", func() { SetPrices(cross(cur), "NVDA:"+num(maxPrice+1), now) })
	uassert.AbortsContains(t, cur, "unknown ticker", func() { SetPrices(cross(cur), "NOPE:1000000", now) })
	uassert.AbortsContains(t, cur, "malformed", func() { SetPrices(cross(cur), "NVDA=1", now) })
}

func TestSkewNeverPaysToTrade(cur realm, t *testing.T) {
	reset()
	quote("MSFT", 100_000000)
	oiLong["MSFT"] = 200_000_000000
	u := trader(t, "arb", 20000_000000)
	usdLedger.Mint(deskAddr, 1000000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	before := BalanceUSD(u)
	id := OpenPerp(cross(cur), "MSFT", false, 500_000000, 10000_000000)
	ClosePerp(cross(cur), id)
	if after := BalanceUSD(u); after >= before {
		t.Fatalf("instant round trip made money: %d -> %d", before, after)
	}
}

func TestShortLimitAtMaxLeverageStillFills(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "limit", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", false, 1_000000, 11_000000, 110_000000)
	quote("NVDA", 111_000000)
	pid := TriggerLimit(cross(cur), id)
	p := mustPerp(pid)
	if n := notionalMicroUSD(111_000000, p.size); n > p.margin*maxLeverage || n < p.margin*maxLeverage-200 {
		t.Fatalf("notional at fill %d vs cap %d", n, p.margin*maxLeverage)
	}
}

func TestFarLimitCannotBuyExtraLeverage(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "cheat", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", false, 1000_000000, 10_000000, 100000)
	pid := TriggerLimit(cross(cur), id)
	p := mustPerp(pid)
	if n := notionalMicroUSD(100_000000, p.size); n > p.margin*maxLeverage {
		t.Fatalf("filled over max leverage: %d", n)
	}
}

func TestLiquidatableListDrivesKeeper(cur realm, t *testing.T) {
	reset()
	quote("AAPL", 100_000000)
	u := trader(t, "liq", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := OpenPerp(cross(cur), "AAPL", true, 10_000000, 100_000000)
	if got := AllLiquidatable(0, 100); got != "" {
		t.Fatalf("healthy position listed: %q", got)
	}
	quote("AAPL", 90_000000)
	if got := AllLiquidatable(0, 100); got != strconv.FormatUint(id, 10) {
		t.Fatalf("underwater position missing: %q", got)
	}
	Liquidate(cross(cur), id)
	if AllLiquidatable(0, 100) != "" {
		t.Fatalf("list not cleared")
	}
}

func TestOversizeMarginRejected(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "huge", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	uassert.AbortsContains(t, cur, "margin", func() { OpenPerp(cross(cur), "NVDA", true, 1_000000, 9223372036854775807) })
	uassert.AbortsContains(t, cur, "margin", func() { PlaceLimit(cross(cur), "NVDA", true, 1_000000, 9223372036854775807, 100_000000) })
}

func TestSetPricesBatch(cur realm, t *testing.T) {
	reset()
	updater = testutils.TestAddress("keeper")
	testing.SetRealm(testing.NewUserRealm(updater))
	now := time.Now().Unix()
	SetPrices(cross(cur), "NVDA:190000000,AAPL:270000000", now)
	if v, at := GetPrice("AAPL"); v != 270000000 || at != now {
		t.Fatalf("AAPL: %d %d", v, at)
	}
	uassert.AbortsContains(t, cur, "malformed", func() { SetPrices(cross(cur), "NVDA=1", now) })
	uassert.AbortsContains(t, cur, "unknown ticker", func() { SetPrices(cross(cur), "NOPE:1", now) })
	testing.SetRealm(testing.NewUserRealm(testutils.TestAddress("stranger")))
	uassert.AbortsContains(t, cur, "updater only", func() { SetPrices(cross(cur), "NVDA:1", now) })
}

func TestPoolOnlyCreditedCollectedFees(cur realm, t *testing.T) {
	reset()
	quote("AAPL", 100_000000)
	lp := trader(t, "fee-lp", 100_000000)
	u := trader(t, "fee-loser", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	PoolDeposit(cross(cur), 100_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := OpenPerp(cross(cur), "AAPL", true, 10_000000, 100_000000)
	before := poolFeesAll
	quote("AAPL", 50_000000)
	Liquidate(cross(cur), id)
	if poolFeesAll != before {
		t.Fatalf("wiped out position paid no fee, pool moved %d", poolFeesAll-before)
	}
}
