package lastcall

import (
	"testing"
	"time"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

func twoUpdaters() (address, address) {
	a, b := testutils.TestAddress("v5-honest"), testutils.TestAddress("v5-other")
	updaters, quorum = []address{a, b}, 2
	return a, b
}

func voteAs(cur realm, from address, open bool) {
	testing.SetRealm(testing.NewUserRealm(from))
	SetMarketOpen(cross(cur), open)
}

func quoteBoth(cur realm, a, b address, quotes string) {
	now := time.Now().Unix()
	push(cur, a, quotes, now)
	push(cur, b, quotes, now)
}

func TestOneUpdaterCannotCloseTheMarketAlone(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	h, m := twoUpdaters()
	voteAs(cur, h, true)
	voteAs(cur, m, true)
	quoteBoth(cur, h, m, "NVDA:100000000")
	u := trader(t, "v5-high", 1000_000000)
	pos := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	voteAs(cur, m, false)
	uassert.True(t, IsMarketOpen())
	testing.SetRealm(testing.NewUserRealm(m))
	uassert.AbortsContains(t, cur, "market is open", func() { Delever(cross(cur), pos) })
	voteAs(cur, h, false)
	uassert.False(t, IsMarketOpen())
}

func TestCutWaitsForAPriceAfterTheClose(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	h, m := twoUpdaters()
	quoteBoth(cur, h, m, "NVDA:100000000")
	u := trader(t, "v5-cut", 1000_000000)
	pos := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	testing.SkipHeights(1)
	voteAs(cur, h, false)
	voteAs(cur, m, false)
	uassert.False(t, IsMarketOpen())
	uassert.Equal(t, "", Overleveraged(0, 10))
	testing.SetRealm(testing.NewUserRealm(m))
	uassert.AbortsContains(t, cur, "after the close", func() { Delever(cross(cur), pos) })
	testing.SkipHeights(1)
	quoteBoth(cur, h, m, "NVDA:100000000")
	Delever(cross(cur), pos)
	p := mustPerp(pos)
	uassert.False(t, overLeveraged(p, 100_000000))
}

func TestLatePartnerCannotPickTheHonestQuote(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	h, m := twoUpdaters()
	usdLedger.Mint(m, 1000_000000)
	quoteBoth(cur, h, m, "NVDA:100000000")
	testing.SkipHeights(1)
	testing.SetRealm(testing.NewUserRealm(m))
	id := OpenPerp(cross(cur), "NVDA", true, 10_000000, 100_000000)
	for _, v := range []string{"101000000", "102500000", "99000000"} {
		testing.SkipHeights(12)
		push(cur, h, "NVDA:"+v, time.Now().Unix())
	}
	uassert.Equal(t, int64(101_000000), submitted["NVDA"][h].Value)
	push(cur, m, "NVDA:100000000", time.Now().Unix())
	testing.SetRealm(testing.NewUserRealm(m))
	p := mustPerp(FillOrder(cross(cur), id))
	if p.entry < 100_000000 {
		t.Fatalf("the late partner filled its long at %d, below both quotes it could use", p.entry)
	}
}

func TestFarShortLimitStaysAtTwoXUntilAPriceAfterTheOpen(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	h, q := twoUpdaters()
	quoteBoth(cur, h, q, "NVDA:100000000")
	voteAs(cur, h, false)
	voteAs(cur, q, false)
	u := trader(t, "v5-far", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	far := PlaceLimit(cross(cur), "NVDA", false, 1000_000000, 100_000000, 100000)
	testing.SkipHeights(3)
	quoteBoth(cur, h, q, "NVDA:100000000")
	testing.SkipHeights(1)
	voteAs(cur, h, true)
	voteAs(cur, q, true)
	uassert.True(t, IsMarketOpen())
	uassert.Equal(t, int64(closedMaxLeverage), maxLevOf("NVDA"))
	testing.SetRealm(testing.NewUserRealm(u))
	p := mustPerp(FillOrder(cross(cur), far))
	if n := notionalMicroUSD(100_000000, p.size); n > p.margin*closedMaxLeverage {
		t.Fatalf("filled above 2x on a pre-open price: notional %d margin %d", n, p.margin)
	}
	testing.SkipHeights(1)
	quoteBoth(cur, h, q, "NVDA:100000000")
	uassert.Equal(t, int64(maxLeverage), maxLevOf("NVDA"))
}

func TestLimitCannotBeCancelledOnAVisiblePendingQuote(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	h, q := twoUpdaters()
	quoteBoth(cur, h, q, "NVDA:100000000")
	u := trader(t, "v5-option", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	far := PlaceLimit(cross(cur), "NVDA", true, 1_000000, 50_000000, 90_000000)
	near := PlaceLimit(cross(cur), "NVDA", true, 1_000000, 50_000000, 99_000000)
	testing.SkipHeights(12)
	push(cur, h, "NVDA:98900000", time.Now().Unix())
	testing.SetRealm(testing.NewUserRealm(u))
	uassert.AbortsContains(t, cur, "cannot be cancelled now", func() { CancelOrder(cross(cur), near) })
	CancelOrder(cross(cur), far)
	uassert.Equal(t, "refunded:cancel", OrderStatus(far))
}

func TestQuoteObservedWithinTheBlockLagDoesNotFill(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	h, q := twoUpdaters()
	quoteBoth(cur, h, q, "NVDA:100000000")
	testing.SkipHeights(1)
	u := trader(t, "v5-lag", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	placed := time.Now().Unix()
	id := OpenPerp(cross(cur), "NVDA", true, 1_000000, 50_000000)
	testing.SkipHeights(1)
	push(cur, h, "NVDA:101000000", placed+1)
	push(cur, q, "NVDA:101000000", placed+1)
	testing.SetRealm(testing.NewUserRealm(u))
	uassert.AbortsContains(t, cur, "next price", func() { FillOrder(cross(cur), id) })
	testing.SkipHeights(3)
	quoteBoth(cur, h, q, "NVDA:101000000")
	FillOrder(cross(cur), id)
	uassert.Equal(t, "filled:1", OrderStatus(id))
}

func TestOneAccountCannotTakeTheWholeOpenInterest(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	hog := trader(t, "v5-hog", 300000_000000)
	testing.SetRealm(testing.NewUserRealm(hog))
	all := mulDiv(oiCap("NVDA"), microUSD, 100_000000)
	uassert.AbortsContains(t, cur, "account's open-interest cap", func() { OpenPerp(cross(cur), "NVDA", true, all, all*50) })
	part := mulDiv(acctCap("NVDA"), microUSD, 100_000000) * 2 / 5
	openFilled(hog, "NVDA", true, part, part*50, 100_000000)
	testing.SetRealm(testing.NewUserRealm(hog))
	fits := OpenPerp(cross(cur), "NVDA", true, part, part*50)
	over := OpenPerp(cross(cur), "NVDA", true, part, part*50)
	next("NVDA", 100_000000)
	FillOrder(cross(cur), fits)
	FillOrder(cross(cur), over)
	uassert.Equal(t, "refunded:account open-interest cap", OrderStatus(over))
	v := trader(t, "v5-other-trader", 1000_000000)
	openFilled(v, "NVDA", true, 1_000000, 50_000000, 100_000000)
}

func TestCloseWaitsWhenAnLPEmptiesThePool(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	usdLedger.Mint(deskAddr, 1000_000000)
	lp := trader(t, "v5-lp", 20000_000000)
	w := trader(t, "v5-winner", 2100_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	shares := PoolDeposit(cross(cur), 20000_000000)
	pos := openFilled(w, "NVDA", true, 200_000000, 2000_000000, 100_000000)
	next("NVDA", 120_000000)
	requestClose(w, pos, 0)
	owed, _, _, _ := sliceSettle(mustPerp(pos), mustPerp(pos).size, 120_000000, time.Now().Unix())
	next("NVDA", 120_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	PoolWithdraw(cross(cur), shares, 0)
	uassert.AbortsContains(t, cur, "in full", func() { FillClose(cross(cur), pos) })
	if got := BalanceUSD(w); got >= owed {
		t.Fatalf("paid %d before the reserve could cover %d", got, owed)
	}
	uassert.Equal(t, closingSize(mustPerp(pos)), mustPerp(pos).size)
}

func TestDeleverRoundingKeepsAHealthyPosition(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 10_000_000_000000)
	u := testutils.TestAddress("v5-dl-owner")
	now := time.Now().Unix()
	p := &perp{id: 1, owner: u, ticker: "NVDA", isLong: false, size: 625873306, entry: 306605190, margin: 23987000487, openTime: now - 4764159}
	nextPerpID = 1
	putItem(perps, ownerPerps, u, 1, p)
	lock(p.margin)
	usdLedger.Mint(deskAddr, p.margin)
	addOI(u, "NVDA", false, notionalMicroUSD(p.entry, p.size))
	marketOpen = false
	quote("NVDA", 325001501)
	testing.SetRealm(testing.NewUserRealm(testutils.TestAddress("v5-anyone")))
	Delever(cross(cur), 1)
	if perps.Get(idKey(1)) == nil {
		t.Fatalf("a healthy position was closed in full by a cut")
	}
	uassert.False(t, overLeveraged(mustPerp(1), 325001501))
}
