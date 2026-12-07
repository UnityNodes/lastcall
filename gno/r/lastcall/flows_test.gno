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
	perps, orders, results = avl.NewTree(), avl.NewTree(), avl.NewTree()
	ownerPerps, ownerOrders = avl.NewTree(), avl.NewTree()
	pendingFees, streamAt, streamEnd, lockedUSD = 0, 0, 0, 0
	if held := usd.BalanceOf(deskAddr); held > 0 {
		usdLedger.Burn(deskAddr, held)
	}
	spotCost = map[costKey]int64{}
	for _, tk := range tickers {
		for _, a := range append(madeTraders, admin) {
			if held := StockBalance(tk, a); held > 0 {
				stocks[tk].ledger.Burn(a, held)
			}
		}
	}
	oiLong, oiShort, acctOI = map[string]int64{}, map[string]int64{}, map[string]int64{}
	skewSnap, snapSeq, ownFlow = map[string][2]int64{}, map[string]int64{}, map[string][2]int64{}
	prices, prevAt = map[string]Price{}, map[string]int64{}
	books, sellSize = map[string]*book{}, map[string]int64{}
	submitted = map[string]map[address]Price{}
	openVotes = map[address]bool{}
	updaters, quorum = []address{admin}, 1
	nextOrderID, nextPerpID = 0, 0
	marketOpen, openedAt, closedAt = true, 0, 0
	closedSeq, sessionSeq = 0, 0
	sessionSide, sessionAcct = map[string]int64{}, map[string]int64{}
}

func quote(ticker string, value int64) {
	prevAt[ticker] = prices[ticker].ObservedAt
	prices[ticker] = Price{Value: value, ObservedAt: time.Now().Unix()}
}

func next(ticker string, value int64) {
	testing.SkipHeights(requestLag/5 + 1)
	quote(ticker, value)
}

func openFilled(owner address, ticker string, isLong bool, size, margin, price int64) uint64 {
	id := openMarket(owner, ticker, isLong, size, margin)
	next(ticker, price)
	return fillOrder(id)
}

func closeFilled(owner address, id uint64, price int64) {
	requestClose(owner, id, 0)
	next(mustPerp(id).ticker, price)
	fillClose(id)
}

func keeper(name string) address {
	k := testutils.TestAddress(name)
	updaters = []address{k}
	return k
}

var madeTraders []address

func trader(t *testing.T, name string, usdAmt int64) address {
	a := testutils.TestAddress(name)
	madeTraders = append(madeTraders, a)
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
	paid := PoolWithdraw(cross(cur), got, 0)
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
	buy := Buy(cross(cur), "NVDA", 800_000000)
	next("NVDA", 190_000000)
	FillOrder(cross(cur), buy)
	sell := Sell(cross(cur), "NVDA", 400_000000)
	next("NVDA", 190_000000)
	FillOrder(cross(cur), sell)
	if got := AvgEntry("NVDA", u); got != 190_000000 {
		t.Fatalf("avg entry after half sell: got %d", got)
	}
}

func TestStalePriceBlocksValueMoves(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 190_000000)
	u := trader(t, "stale", 5000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	buy := Buy(cross(cur), "NVDA", 2_000000)
	open := OpenPerp(cross(cur), "NVDA", true, 1_000000, 100_000000)
	next("NVDA", 190_000000)
	FillOrder(cross(cur), buy)
	id := FillOrder(cross(cur), open)
	testing.SkipHeights(maxPriceAge/5 + 10)
	if IsFresh("NVDA") {
		t.Fatalf("price should be stale")
	}
	uassert.AbortsContains(t, cur, "stale", func() { Buy(cross(cur), "NVDA", 1_000000) })
	uassert.AbortsContains(t, cur, "stale", func() { Sell(cross(cur), "NVDA", 1_000000) })
	uassert.AbortsContains(t, cur, "stale", func() { OpenPerp(cross(cur), "NVDA", true, 1_000000, 100_000000) })
	ClosePerp(cross(cur), id)
	uassert.AbortsContains(t, cur, "next price", func() { FillClose(cross(cur), id) })
}

func TestSetPricesRejectsBadQuotes(cur realm, t *testing.T) {
	reset()
	k := keeper("keeper")
	testing.SetRealm(testing.NewUserRealm(k))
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
	order := OpenPerp(cross(cur), "MSFT", false, 500_000000, 10000_000000)
	next("MSFT", 100_000000)
	id := FillOrder(cross(cur), order)
	ClosePerp(cross(cur), id)
	next("MSFT", 100_000000)
	FillClose(cross(cur), id)
	if after := BalanceUSD(u); after >= before {
		t.Fatalf("round trip made money: %d -> %d", before, after)
	}
}

func TestShortLimitAtMaxLeverageStillFills(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "limit", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", false, 1_000000, 11_000000, 110_000000)
	next("NVDA", 111_000000)
	p := mustPerp(FillOrder(cross(cur), id))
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
	next("NVDA", 100_000000)
	p := mustPerp(FillOrder(cross(cur), id))
	if n := notionalMicroUSD(100_000000, p.size); n > p.margin*maxLeverage {
		t.Fatalf("filled over max leverage: %d", n)
	}
}

func TestLiquidatableListDrivesKeeper(cur realm, t *testing.T) {
	reset()
	quote("AAPL", 100_000000)
	u := trader(t, "liq", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	order := OpenPerp(cross(cur), "AAPL", true, 10_000000, 100_000000)
	next("AAPL", 100_000000)
	id := FillOrder(cross(cur), order)
	if got := AllLiquidatable(0, 100); got != "" {
		t.Fatalf("healthy position listed: %q", got)
	}
	quote("AAPL", 90_000000)
	if got := AllLiquidatable(0, 100); got != strconv.FormatUint(id, 10)+",900000000" {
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
	k := keeper("keeper")
	testing.SetRealm(testing.NewUserRealm(k))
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
	order := OpenPerp(cross(cur), "AAPL", true, 10_000000, 100_000000)
	next("AAPL", 100_000000)
	id := FillOrder(cross(cur), order)
	before := poolFeesAll
	quote("AAPL", 50_000000)
	Liquidate(cross(cur), id)
	if poolFeesAll != before {
		t.Fatalf("wiped out position paid no fee, pool moved %d", poolFeesAll-before)
	}
}
