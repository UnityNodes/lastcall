package lastcall

import (
	"strings"
	"testing"

	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/ufmt/v0"
)

func TestAMarketOrderCannotWaitForABetterPrice(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v7-wait", 200_000000)
	id := openMarket(u, "NVDA", true, 1_000000, 50_000000)
	next("NVDA", 101_000000)
	next("NVDA", 99_000000)
	uassert.Equal(t, ufmt.Sprintf("%d", id), ReadyOrders(0, 10))
	uassert.Equal(t, uint64(0), fillOrder(id))
	uassert.Equal(t, "refunded:missed the next price", OrderStatus(id))
	uassert.Equal(t, int64(200_000000), BalanceUSD(u))
	uassert.Equal(t, int64(0), LockedUSD())
}

func TestASpotBuyCannotWaitForABetterPrice(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("MSFT", 400_000000)
	u := trader(t, "v7-buy", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := Buy(cross(cur), "MSFT", 1_000000)
	next("MSFT", 401_000000)
	next("MSFT", 395_000000)
	fillOrder(id)
	uassert.Equal(t, "refunded:missed the next price", OrderStatus(id))
	uassert.Equal(t, int64(1000_000000), BalanceUSD(u))
	uassert.Equal(t, int64(0), StockBalance("MSFT", u))
}

func TestACloseCannotWaitForABetterPrice(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v7-close", 200_000000)
	pos := openFilled(u, "NVDA", true, 1_000000, 50_000000, 100_000000)
	requestClose(u, pos, 0)
	uassert.Equal(t, int64(1_000000), closingSize(mustPerp(pos)))
	next("NVDA", 90_000000)
	next("NVDA", 110_000000)
	uassert.Equal(t, int64(0), closingSize(mustPerp(pos)))
	uassert.Equal(t, ufmt.Sprintf("%d", pos), ReadyCloses(0, 10))
	fillClose(pos)
	p := mustPerp(pos)
	uassert.Equal(t, int64(1_000000), p.size)
	uassert.Equal(t, int64(0), p.closeAt)
	uassert.Equal(t, "0", strings.Split(PerpsOf(u), ",")[11])
	requestClose(u, pos, 0)
	next("NVDA", 110_000000)
	fillClose(pos)
	uassert.Equal(t, "", PerpsOf(u))
}

func TestAnExpiredCloseCanBeAskedAgain(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v7-ttl", 200_000000)
	pos := openFilled(u, "NVDA", true, 1_000000, 50_000000, 100_000000)
	requestClose(u, pos, 0)
	testing.SkipHeights(orderTTL/5 + 1)
	uassert.Equal(t, int64(0), closingSize(mustPerp(pos)))
	requestClose(u, pos, 0)
	uassert.Equal(t, int64(1_000000), closingSize(mustPerp(pos)))
}

func TestACutDropsAPartialCloseRequest(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 100000_000000)
	u := trader(t, "v7-cut", 1000_000000)
	id := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	requestClose(u, id, 6_000000)
	marketOpen = false
	quote("NVDA", 105_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	Delever(cross(cur), id)
	p := mustPerp(id)
	uassert.Equal(t, int64(0), p.closeAt)
	uassert.Equal(t, int64(0), closingSize(p))
	uassert.True(t, p.size > 1_000000)
}

func TestAnLPCannotLeaveWithTheMoneyBehindSpotShares(cur realm, t *testing.T) {
	reset()
	quote("MSFT", 400_000000)
	lp := trader(t, "v7-lp", 1000_000000)
	holder := trader(t, "v7-holder", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	shares := PoolDeposit(cross(cur), 1000_000000)
	testing.SetRealm(testing.NewUserRealm(holder))
	id := Buy(cross(cur), "MSFT", 2_000000)
	next("MSFT", 400_000000)
	fillOrder(id)
	next("MSFT", 450_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	got := PoolWithdraw(cross(cur), shares, 0)
	if left := freeReserve(); left < notionalMicroUSD(450_000000, 2_000000) {
		t.Fatalf("the LP took %d and left %d for shares worth %d", got, left, notionalMicroUSD(450_000000, 2_000000))
	}
	testing.SetRealm(testing.NewUserRealm(holder))
	sell := Sell(cross(cur), "MSFT", 2_000000)
	next("MSFT", 450_000000)
	fillOrder(sell)
	uassert.Equal(t, "filled", OrderStatus(sell))
}

func TestTheReserveOwesEachWinnerWhateverTheLosersLose(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 50_000000)
	a := trader(t, "v7-own-a", 1000_000000)
	b := trader(t, "v7-own-b", 1000_000000)
	openFilled(a, "NVDA", true, 1_000000, 30_000000, 50_000000)
	quote("NVDA", 150_000000)
	openFilled(b, "NVDA", true, 1_000000, 30_000000, 150_000000)
	quote("NVDA", 100_000000)
	if owed := owedToTraders(); owed < 50_000000 || owed > 50_500000 {
		t.Fatalf("a long up $50 beside a long down $50 should owe about $50, got %d", owed)
	}
}

func TestASaleWaitingForAPriceIsOwedToo(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("MSFT", 400_000000)
	u := trader(t, "v7-sell", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := Buy(cross(cur), "MSFT", 1_000000)
	next("MSFT", 400_000000)
	fillOrder(id)
	before := owedToTraders()
	Sell(cross(cur), "MSFT", 1_000000)
	uassert.Equal(t, before, owedToTraders())
}

func TestTheOwedBookStaysSmallAndEmptiesOnClose(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	ids := []uint64{}
	for i := 0; i < 40; i++ {
		u := trader(t, ufmt.Sprintf("v7-many-%d", i), 100_000000)
		ids = append(ids, openFilled(u, "NVDA", i%2 == 0, 1_000000, 20_000000, 100_000000+int64(i)*10000))
	}
	if len(books) > 4 {
		t.Fatalf("40 positions within 0.4%% made %d books", len(books))
	}
	quote("NVDA", 120_000000)
	if owed := owedToTraders(); owed < 390_000000 || owed > 410_000000 {
		t.Fatalf("20 longs up about $20 each, got %d", owed)
	}
	for i, id := range ids {
		closeFilled(mustPerp(id).owner, id, 120_000000+int64(i))
	}
	uassert.Equal(t, 0, len(books))
}

func TestASpotSaleCountsUntilItFillsOrIsRefunded(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("MSFT", 400_000000)
	u := trader(t, "v7-sellsize", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := Buy(cross(cur), "MSFT", 1_000000)
	next("MSFT", 400_000000)
	fillOrder(id)
	s := Sell(cross(cur), "MSFT", 1_000000)
	uassert.Equal(t, int64(1_000000), sellSize["MSFT"])
	next("MSFT", 300_000000)
	fillOrder(s)
	uassert.Equal(t, "refunded:price moved", OrderStatus(s))
	uassert.Equal(t, int64(0), sellSize["MSFT"])
}
