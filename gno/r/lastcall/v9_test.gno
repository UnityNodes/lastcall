package lastcall

import (
	"strings"
	"testing"

	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/ufmt/v0"
)

func TestSpotTradesOnlyWhileTheMarketIsOpen(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v9-spot", 10000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := Buy(cross(cur), "NVDA", 10_000000)
	next("NVDA", 100_000000)
	FillOrder(cross(cur), id)
	marketOpen = false
	quote("NVDA", 100_000000)
	uassert.AbortsContains(t, cur, "spot trades while the US market is open", func() { Buy(cross(cur), "NVDA", 10_000000) })
	uassert.AbortsContains(t, cur, "spot trades while the US market is open", func() { Sell(cross(cur), "NVDA", 5_000000) })
	uassert.Equal(t, int64(10_000000), mustStock("NVDA").token.BalanceOf(u))
	marketOpen = true
	quote("NVDA", 108_000000)
	sell := Sell(cross(cur), "NVDA", 5_000000)
	next("NVDA", 108_000000)
	FillOrder(cross(cur), sell)
	uassert.Equal(t, "filled", OrderStatus(sell))
}

func TestAnOrderPlacedBeforeTheCloseStillFills(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v9-late", 10000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := Buy(cross(cur), "NVDA", 1_000000)
	marketOpen = false
	next("NVDA", 101_000000)
	FillOrder(cross(cur), id)
	uassert.Equal(t, "filled", OrderStatus(id))
}

func TestDeleverManyCutsEveryOverleveragedPosition(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("NVDA", 100_000000)
	ids := []string{}
	for i := 0; i < 12; i++ {
		u := trader(t, ufmt.Sprintf("v9-cut-%d", i), 200_000000)
		ids = append(ids, ufmt.Sprintf("%d", openFilled(u, "NVDA", i%2 == 0, 1_000000, 10_000000, 100_000000)))
	}
	calm := trader(t, "v9-calm", 200_000000)
	safe := openFilled(calm, "NVDA", true, 1_000000, 60_000000, 100_000000)
	uassert.Equal(t, 0, DeleverMany(cross(cur), strings.Join(ids, ";")))
	marketOpen = false
	quote("NVDA", 101_000000)
	uassert.Equal(t, 12, len(strings.Split(Overleveraged(0, 50), ";")))
	all := append(ids, ufmt.Sprintf("%d", safe), "999")
	uassert.Equal(t, 12, DeleverMany(cross(cur), strings.Join(all, ";")))
	uassert.Equal(t, "", Overleveraged(0, 50))
	uassert.Equal(t, int64(1_000000), mustPerp(safe).size)
	uassert.Equal(t, 0, DeleverMany(cross(cur), strings.Join(all, ";")))
}

func TestLiquidateManyAndTriggerStopsActOnlyOnReadyPositions(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("AAPL", 100_000000)
	ids := []string{}
	for i := 0; i < 5; i++ {
		u := trader(t, ufmt.Sprintf("v9-liq-%d", i), 200_000000)
		ids = append(ids, ufmt.Sprintf("%d", openFilled(u, "AAPL", true, 1_000000, 10_000000, 100_000000)))
	}
	s := trader(t, "v9-stop", 200_000000)
	stopped := openFilled(s, "AAPL", true, 1_000000, 50_000000, 100_000000)
	testing.SetRealm(testing.NewUserRealm(s))
	SetStops(cross(cur), stopped, 95_000000, 0)
	all := append(ids, ufmt.Sprintf("%d", stopped))
	uassert.Equal(t, 0, LiquidateMany(cross(cur), strings.Join(all, ";")))
	uassert.Equal(t, 0, TriggerStops(cross(cur), strings.Join(all, ";")))
	next("AAPL", 90_000000)
	uassert.Equal(t, 5, LiquidateMany(cross(cur), strings.Join(all, ";")))
	uassert.Equal(t, 1, TriggerStops(cross(cur), strings.Join(all, ";")))
	uassert.Equal(t, "", PerpsOf(s))
	uassert.Equal(t, 0, OpenPerpCount())
}

func TestRiskListsCarryNotionalSoTheKeeperCutsTheLargestFirst(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("TSLA", 100_000000)
	small := openFilled(trader(t, "v9-small", 200_000000), "TSLA", true, 1_000000, 10_000000, 100_000000)
	big := openFilled(trader(t, "v9-big", 2000_000000), "TSLA", false, 10_000000, 100_000000, 100_000000)
	marketOpen = false
	quote("TSLA", 100_000000)
	want := ufmt.Sprintf("%d,100000000;%d,1000000000", small, big)
	uassert.Equal(t, want, Overleveraged(0, 10))
}
