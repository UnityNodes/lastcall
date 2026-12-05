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
