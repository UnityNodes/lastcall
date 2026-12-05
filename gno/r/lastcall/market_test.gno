package lastcall

import (
	"testing"

	"gno.land/p/nt/uassert/v0"
)

func TestClosedMarketCapsNewPerpsAtTwoX(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "weekend", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	marketOpen = false
	uassert.Equal(t, "0,0,250000000000,2", OIOf("NVDA"))
	uassert.AbortsContains(t, cur, "max leverage", func() { OpenPerp(cross(cur), "NVDA", true, 3_000000, 100_000000) })
	id := openFilled(u, "NVDA", true, 2_000000, 100_000000, 100_000000)
	closeFilled(u, id, 100_000000)
	marketOpen = true
	uassert.Equal(t, "0,0,250000000000,10", OIOf("NVDA"))
	openFilled(u, "NVDA", true, 3_000000, 100_000000, 100_000000)
}

func TestClosedMarketKeepsLowerOverride(t *testing.T) {
	reset()
	maxLevOv["TSLA"] = 1
	marketOpen = false
	uassert.Equal(t, int64(1), maxLevOf("TSLA"))
	maxLevOv["TSLA"] = 0
	marketOpen = true
}

func TestHighLeverageLimitWaitsForTheOpen(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "queued", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	marketOpen = false
	high := PlaceLimit(cross(cur), "NVDA", true, 5_000000, 100_000000, 100_000000)
	low := PlaceLimit(cross(cur), "NVDA", true, 1_000000, 100_000000, 100_000000)
	next("NVDA", 100_000000)
	uassert.AbortsContains(t, cur, "waits for the open", func() { FillOrder(cross(cur), high) })
	FillOrder(cross(cur), low)
	marketOpen = true
	pid := FillOrder(cross(cur), high)
	uassert.Equal(t, int64(5_000000), mustPerp(pid).size)
}
