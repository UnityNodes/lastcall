package lastcall

import (
	"strings"
	"testing"
	"time"

	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/ufmt/v0"
)

func closeTheMarket() {
	testing.SkipHeights(1)
	marketOpen = false
	closedAt = time.Now().Unix()
	closedSeq++
}

func openTheMarket() {
	testing.SkipHeights(1)
	marketOpen = true
	openedAt = time.Now().Unix()
}

func lastField(row string) string {
	f := strings.Split(row, ",")
	return f[len(f)-1]
}

func TestClosedMarketPerpsAreCappedPerAccountAndSide(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("AMZN", 100_000000)
	closeTheMarket()
	next("AMZN", 100_000000)
	a := trader(t, "v10-a", 100000_000000)
	openFilled(a, "AMZN", true, 20_000000, 1000_000000, 100_000000)
	uassert.PanicsContains(t, cur, "closed-market account cap", func() { openMarket(a, "AMZN", true, 6_000000, 300_000000) })
	for i := 0; i < 10; i++ {
		u := trader(t, ufmt.Sprintf("v10-s%d", i), 100000_000000)
		openFilled(u, "AMZN", true, 22_000000, 1100_000000, 100_000000)
	}
	late := trader(t, "v10-late", 100000_000000)
	uassert.PanicsContains(t, cur, "closed-market side cap", func() { openMarket(late, "AMZN", true, 11_000000, 550_000000) })
	uassert.PanicsContains(t, cur, "capped at $2500 per account and $25000 per side", func() { openMarket(late, "AMZN", true, 11_000000, 550_000000) })
	short := openFilled(late, "AMZN", false, 20_000000, 1000_000000, 100_000000)
	uassert.True(t, short > 0)
	caps := strings.Split(ClosedCapsOf(a, "AMZN"), ",")
	uassert.Equal(t, "1", caps[0])
	uassert.Equal(t, "2500000000", caps[3])
	uassert.Equal(t, "25000000000", caps[6])
	uassert.True(t, len(caps[4]) == 11 && caps[4] > "23900000000")
	openTheMarket()
	next("AMZN", 110_000000)
	big := trader(t, "v10-big", 100000_000000)
	uassert.True(t, openFilled(big, "AMZN", true, 100_000000, 5500_000000, 110_000000) > 0)
	uassert.Equal(t, "0", strings.Split(ClosedCapsOf(a, "AMZN"), ",")[0])
}

func TestTheReviewersFiveAccountsCannotLoadAKnownClose(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("AMZN", 100_000000)
	closeTheMarket()
	next("AMZN", 100_000000)
	for i := 0; i < 5; i++ {
		u := trader(t, ufmt.Sprintf("v10-whale%d", i), 100000_000000)
		uassert.PanicsContains(t, cur, "closed-market account cap", func() { openMarket(u, "AMZN", true, 500_000000, 25000_000000) })
	}
	uassert.Equal(t, int64(0), oiLong["AMZN"])
}

func TestAClosedSessionPositionFreesItsCapWhenItCloses(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("NVDA", 100_000000)
	closeTheMarket()
	next("NVDA", 100_000000)
	demo := trader(t, "v10-demo", 100000_000000)
	for i := 0; i < 4; i++ {
		id := openFilled(demo, "NVDA", true, 20_000000, 1000_000000, 100_000000)
		uassert.Equal(t, "0", lastField(PerpsOf(demo)))
		closeFilled(demo, id, 100_000000)
	}
	uassert.Equal(t, "", PerpsOf(demo))
	uassert.Equal(t, "0", strings.Split(ClosedCapsOf(demo, "NVDA"), ",")[1])
}

func TestAPositionHeldIntoTheCloseLeavesOnTheFirstPriceAfterTheOpen(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("TSLA", 100_000000)
	u := trader(t, "v10-held", 10000_000000)
	id := openFilled(u, "TSLA", true, 10_000000, 1000_000000, 100_000000)
	closeTheMarket()
	next("TSLA", 100_000000)
	uassert.Equal(t, "1", lastField(PerpsOf(u)))
	testing.SetRealm(testing.NewUserRealm(u))
	uassert.AbortsContains(t, cur, "open at the US close", func() { ClosePerp(cross(cur), id) })
	uassert.AbortsContains(t, cur, "open at the US close", func() { ClosePartial(cross(cur), id, 1_000000) })
	openTheMarket()
	uassert.AbortsContains(t, cur, "open at the US close", func() { ClosePerp(cross(cur), id) })
	next("TSLA", 90_000000)
	uassert.Equal(t, "0", lastField(PerpsOf(u)))
	ClosePerp(cross(cur), id)
	next("TSLA", 90_000000)
	FillClose(cross(cur), id)
	uassert.Equal(t, "", PerpsOf(u))
}

func TestACloseAskedBeforeTheCloseStillFillsOnTheNextPrice(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("MSFT", 100_000000)
	u := trader(t, "v10-early", 10000_000000)
	id := openFilled(u, "MSFT", false, 10_000000, 1000_000000, 100_000000)
	requestClose(u, id, 0)
	closeTheMarket()
	next("MSFT", 101_000000)
	fillClose(id)
	uassert.Equal(t, "", PerpsOf(u))
}

func TestAStopSetAfterTheCloseWaitsForTheOpen(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("AAPL", 100_000000)
	before := trader(t, "v10-stop-before", 10000_000000)
	after := trader(t, "v10-stop-after", 10000_000000)
	early := openFilled(before, "AAPL", true, 10_000000, 1000_000000, 100_000000)
	late := openFilled(after, "AAPL", true, 10_000000, 1000_000000, 100_000000)
	testing.SetRealm(testing.NewUserRealm(before))
	SetStops(cross(cur), early, 98_000000, 0)
	closeTheMarket()
	next("AAPL", 99_500000)
	testing.SetRealm(testing.NewUserRealm(after))
	SetStops(cross(cur), late, 98_000000, 0)
	next("AAPL", 97_000000)
	uassert.Equal(t, ufmt.Sprintf("%d,970000000", early), ReadyStops(0, 10))
	uassert.Equal(t, 1, TriggerStops(cross(cur), ufmt.Sprintf("%d;%d", early, late)))
	uassert.AbortsContains(t, cur, "waits for the first price after the open", func() { TriggerStop(cross(cur), late) })
	openTheMarket()
	next("AAPL", 95_000000)
	uassert.Equal(t, 1, TriggerStops(cross(cur), ufmt.Sprintf("%d", late)))
	uassert.Equal(t, "", PerpsOf(after))
}

func TestMaxPendingOrdersIsReadable(cur realm, t *testing.T) {
	uassert.Equal(t, maxPendingOrders, MaxPendingOrders())
}

func TestALimitOverTheClosedCapCanBeCancelledWhileClosed(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	h, q := twoUpdaters()
	quoteBoth(cur, h, q, "NVDA:100000000")
	voteAs(cur, h, false)
	voteAs(cur, q, false)
	testing.SkipHeights(1)
	quoteBoth(cur, h, q, "NVDA:100000000")
	u := trader(t, "v10-limit", 100000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", true, 30_000000, 1600_000000, 101_000000)
	testing.SkipHeights(100)
	now := time.Now().Unix()
	push(cur, h, "NVDA:100000000", now-1)
	push(cur, q, "NVDA:100000000", now)
	uassert.Equal(t, "", ReadyOrders(0, 10))
	uassert.True(t, pendingReach(mustOrder(id)))
	testing.SetRealm(testing.NewUserRealm(u))
	CancelOrder(cross(cur), id)
	uassert.Equal(t, "", OrdersOf(u))
}

func TestALimitOverTheClosedCapFillsAfterTheOpen(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("NVDA", 100_000000)
	closeTheMarket()
	next("NVDA", 100_000000)
	u := trader(t, "v10-limit-open", 100000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", true, 30_000000, 1600_000000, 101_000000)
	next("NVDA", 100_000000)
	uassert.AbortsContains(t, cur, "closed-market account cap", func() { FillOrder(cross(cur), id) })
	openTheMarket()
	next("NVDA", 100_000000)
	uassert.True(t, FillOrder(cross(cur), id) > 0)
}

func TestMaxPriceAgeIsReadable(cur realm, t *testing.T) {
	uassert.Equal(t, int64(maxPriceAge), MaxPriceAge())
}

func TestClosedSessionCountersReturnToZeroAfterAPartialCloseAndLiquidation(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("AMZN", 100_000000)
	closeTheMarket()
	next("AMZN", 100_000000)
	a := trader(t, "v10-liq", 100000_000000)
	b := trader(t, "v10-part", 100000_000000)
	la := openFilled(a, "AMZN", true, 20_000000, 1000_000000, 100_000000)
	lb := openFilled(b, "AMZN", true, 20_000000, 1000_000000, 100_000000)
	requestClose(b, lb, 7_000000)
	next("AMZN", 100_000000)
	fillClose(lb)
	next("AMZN", 54_000000)
	uassert.True(t, liquidationActionable(mustPerp(la)))
	uassert.True(t, liquidationActionable(mustPerp(lb)))
	LiquidateMany(cross(cur), ufmt.Sprintf("%d;%d", la, lb))
	uassert.Equal(t, "1,0,0,2500000000,0,0,25000000000", ClosedCapsOf(a, "AMZN"))
	uassert.Equal(t, int64(0), oiLong["AMZN"])
	uassert.True(t, strings.HasPrefix(ClosedCapsOf(b, "AMZN"), "1,0,0,"))
}
