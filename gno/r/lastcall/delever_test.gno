package lastcall

import (
	"testing"

	"gno.land/p/nt/uassert/v0"
)

func TestCloseCutsPositionsToTwoX(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 100000_000000)
	u := trader(t, "levered", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	uassert.AbortsContains(t, cur, "market is open", func() { Delever(cross(cur), id) })
	marketOpen = false
	quote("NVDA", 105_000000)
	uassert.Equal(t, "1,1050000000", Overleveraged(0, 10))
	Delever(cross(cur), id)
	p := mustPerp(id)
	if n := notionalMicroUSD(105_000000, p.size); n > p.margin*closedMaxLeverage {
		t.Fatalf("still over 2x: notional %d margin %d", n, p.margin)
	}
	if p.margin <= 100_000000 || p.size < 1_000000 {
		t.Fatalf("cut kept too little: size %d margin %d", p.size, p.margin)
	}
	uassert.Equal(t, "", Overleveraged(0, 10))
	uassert.AbortsContains(t, cur, "within", func() { Delever(cross(cur), id) })
	uassert.Equal(t, LockedUSD(), p.margin)
}

func TestLosingPositionIsCutToo(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 100000_000000)
	u := trader(t, "loser", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := openFilled(u, "NVDA", false, 10_000000, 100_000000, 100_000000)
	marketOpen = false
	quote("NVDA", 104_000000)
	Delever(cross(cur), id)
	p := mustPerp(id)
	if n := notionalMicroUSD(104_000000, p.size); n > p.margin*closedMaxLeverage {
		t.Fatalf("still over 2x: notional %d margin %d", n, p.margin)
	}
}

func TestAddedMarginKeepsTheSize(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "topper", 2000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	AddMargin(cross(cur), id, 400_000000)
	marketOpen = false
	uassert.Equal(t, "", Overleveraged(0, 10))
	uassert.AbortsContains(t, cur, "within", func() { Delever(cross(cur), id) })
	uassert.Equal(t, int64(10_000000), mustPerp(id).size)
	uassert.Equal(t, int64(500_000000), LockedUSD())
}

func TestHedgedPairCannotFarmAGapAfterTheCut(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 100000_000000)
	u := trader(t, "hedger", 1000_000000)
	w := trader(t, "hedger-2", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	before := BalanceUSD(u) + BalanceUSD(w)
	long := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	short := openFilled(w, "NVDA", false, 10_000000, 100_000000, 100_000000)
	marketOpen = false
	quote("NVDA", 100_000000)
	Delever(cross(cur), long)
	Delever(cross(cur), short)
	marketOpen = true
	quote("NVDA", 130_000000)
	if perps.Get(idKey(short)) != nil && liquidatable(mustPerp(short), 130_000000) {
		Liquidate(cross(cur), short)
	}
	closeFilled(u, long, 130_000000)
	if perps.Get(idKey(short)) != nil {
		closeFilled(w, short, 130_000000)
	}
	if after := BalanceUSD(u) + BalanceUSD(w); after >= before {
		t.Fatalf("a 30%% gap paid the hedge: %d -> %d", before, after)
	}
}

func TestCutWaitsWhenTheReserveCannotPayTheWinner(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "winner", 1000_000000)
	id := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	marketOpen = false
	quote("NVDA", 105_000000)
	uassert.AbortsContains(t, cur, "reserve cannot pay", func() { Delever(cross(cur), id) })
	if mustPerp(id).size != 10_000000 {
		t.Fatalf("position changed")
	}
}
