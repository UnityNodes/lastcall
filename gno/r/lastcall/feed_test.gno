package lastcall

import (
	"testing"
	"time"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

func threeKeepers() (address, address, address) {
	a, b, c := testutils.TestAddress("feed-a"), testutils.TestAddress("feed-b"), testutils.TestAddress("feed-c")
	updaters, quorum = []address{a, b, c}, 2
	return a, b, c
}

func push(cur realm, from address, quotes string, at int64) {
	testing.SetRealm(testing.NewUserRealm(from))
	SetPrices(cross(cur), quotes, at)
}

func TestOneUpdaterCannotSetOrMoveThePrice(cur realm, t *testing.T) {
	reset()
	a, b, c := threeKeepers()
	now := time.Now().Unix()
	push(cur, a, "NVDA:500000000", now-10)
	uassert.False(t, IsFresh("NVDA"))
	push(cur, b, "NVDA:100000000", now-10)
	uassert.False(t, IsFresh("NVDA"))
	push(cur, c, "NVDA:100500000", now)
	v, at := GetPrice("NVDA")
	uassert.Equal(t, int64(100_250000), v)
	uassert.Equal(t, now-10, at)
}

func TestMedianOfThreeIgnoresTheOutlier(cur realm, t *testing.T) {
	reset()
	a, b, c := threeKeepers()
	now := time.Now().Unix()
	push(cur, a, "NVDA:100000000", now)
	push(cur, b, "NVDA:900000000", now)
	uassert.False(t, IsFresh("NVDA"))
	push(cur, c, "NVDA:101000000", now)
	v, _ := GetPrice("NVDA")
	uassert.Equal(t, int64(100_500000), v)
	quorum = 3
	push(cur, a, "NVDA:100000000", now+1)
	push(cur, b, "NVDA:900000000", now+1)
	push(cur, c, "NVDA:101000000", now+1)
	_, at := GetPrice("NVDA")
	uassert.Equal(t, now, at)
}

func TestPriceUsesOnlyQuotesNewerThanTheLastPrice(cur realm, t *testing.T) {
	reset()
	a, b, c := threeKeepers()
	now := time.Now().Unix()
	push(cur, a, "NVDA:100000000", now-30)
	push(cur, b, "NVDA:100000000", now-30)
	push(cur, c, "NVDA:100800000", now)
	_, at := GetPrice("NVDA")
	uassert.Equal(t, now-30, at)
	push(cur, a, "NVDA:101000000", now)
	v, at := GetPrice("NVDA")
	uassert.Equal(t, int64(100_900000), v)
	uassert.Equal(t, now, at)
}

func TestQuotesTooFarApartDoNotCombine(cur realm, t *testing.T) {
	reset()
	a, b, _ := threeKeepers()
	now := time.Now().Unix()
	push(cur, a, "NVDA:100000000", now-quoteWindow-1)
	push(cur, b, "NVDA:100000000", now)
	uassert.False(t, IsFresh("NVDA"))
}

func TestMarketOpensOnlyOnAQuorum(cur realm, t *testing.T) {
	reset()
	marketOpen = false
	a, b, c := threeKeepers()
	testing.SetRealm(testing.NewUserRealm(a))
	SetMarketOpen(cross(cur), true)
	uassert.False(t, IsMarketOpen())
	testing.SetRealm(testing.NewUserRealm(b))
	SetMarketOpen(cross(cur), true)
	uassert.True(t, IsMarketOpen())
	testing.SetRealm(testing.NewUserRealm(c))
	SetMarketOpen(cross(cur), false)
	uassert.True(t, IsMarketOpen())
	testing.SetRealm(testing.NewUserRealm(a))
	SetMarketOpen(cross(cur), false)
	uassert.False(t, IsMarketOpen())
}

func TestMedian(t *testing.T) {
	uassert.Equal(t, int64(5), median([]int64{9, 5, 1}))
	uassert.Equal(t, int64(4), median([]int64{9, 1, 5, 3}))
	uassert.Equal(t, int64(7), median([]int64{7}))
}

func TestOldQuoteCannotDragThePriceBack(cur realm, t *testing.T) {
	reset()
	a, b, c := threeKeepers()
	now := time.Now().Unix()
	push(cur, a, "NVDA:100000000", now)
	push(cur, b, "NVDA:100000000", now-1000)
	if _, ok := prices["NVDA"]; ok {
		t.Fatalf("a quote 1000 s older than the newest formed a price")
	}
	push(cur, c, "NVDA:100000000", now)
	if _, at := GetPrice("NVDA"); at != now {
		t.Fatalf("stamp %d want %d", at, now)
	}
}

func TestFutureStampIsLoweredToTheBlockTime(cur realm, t *testing.T) {
	reset()
	k := keeper("ahead")
	usdLedger.Mint(deskAddr, 100000_000000)
	u := trader(t, "sniper", 1000_000000)
	now := time.Now().Unix()
	push(cur, k, "NVDA:100000000", now+50)
	if _, at := GetPrice("NVDA"); at != now {
		t.Fatalf("stamp %d want %d", at, now)
	}
	testing.SetRealm(testing.NewUserRealm(u))
	id := OpenPerp(cross(cur), "NVDA", true, 1_000000, 100_000000)
	uassert.Equal(t, "", ReadyOrders(0, 10))
	uassert.AbortsContains(t, cur, "next price", func() { FillOrder(cross(cur), id) })
}

func TestMarketVoteOfShowsEachUpdatersVote(cur realm, t *testing.T) {
	reset()
	a, b, _ := threeKeepers()
	uassert.Equal(t, "none", MarketVoteOf(a))
	testing.SetRealm(testing.NewUserRealm(a))
	SetMarketOpen(cross(cur), false)
	testing.SetRealm(testing.NewUserRealm(b))
	SetMarketOpen(cross(cur), true)
	uassert.Equal(t, "closed", MarketVoteOf(a))
	uassert.Equal(t, "open", MarketVoteOf(b))
}
