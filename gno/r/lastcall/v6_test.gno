package lastcall

import (
	"testing"
	"time"

	"gno.land/p/nt/uassert/v0"
)

func TestLongAtTopLeverageStaysWithinItAtEntry(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	oiLong["NVDA"] = 200000_000000
	u := trader(t, "v6-lev", 200_000000)
	uassert.PanicsContains(t, cur, "max leverage", func() {
		openPositionCore(u, "NVDA", true, 10_000000, 100_000000, 100_000000, 0)
	})
	pos := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	p := mustPerp(pos)
	uassert.True(t, p.entry > 100_000000)
	uassert.True(t, p.size < 10_000000)
	if held := notionalMicroUSD(p.entry, p.size); held > p.margin*maxLevOf("NVDA") {
		t.Fatalf("entry notional %d over %dx of margin %d", held, maxLevOf("NVDA"), p.margin)
	}
}

func TestPartialCloseHasAMinimumAndLeavesNoDust(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v6-min", 500_000000)
	pos := openFilled(u, "NVDA", true, 2_000000, 100_000000, 100_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	uassert.AbortsContains(t, cur, "at least 0.001", func() { ClosePartial(cross(cur), pos, 999) })
	uassert.AbortsContains(t, cur, "close all of it", func() { ClosePartial(cross(cur), pos, 1_999500) })
	ClosePartial(cross(cur), pos, 1_000000)
	uassert.Equal(t, int64(1_000000), closingSize(mustPerp(pos)))
}

func TestOpenInterestLeavesNothingBehindAfterOddSlices(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	oiShort["NVDA"] = 300_000000
	u := trader(t, "v6-dust", 1000_000000)
	pos := openFilled(u, "NVDA", true, 3_333333, 100_000000, 100_123457)
	key := acctKey(u, "NVDA", true)
	uassert.True(t, acctOI[key] > 0)
	for i := 0; i < 2; i++ {
		requestClose(u, pos, 1_111111)
		next("NVDA", 101_777777+int64(i)*3)
		fillClose(pos)
	}
	closeFilled(u, pos, 99_999991)
	uassert.Equal(t, int64(0), acctOI[key])
	uassert.Equal(t, int64(0), oiLong["NVDA"])
}

func TestOneAccountCannotHoldBothSides(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v6-pair", 1000_000000)
	limit := placePerp(u, "limit", "NVDA", false, 1_000000, 50_000000, 120_000000, 120_000000, maxLevOf("NVDA"))
	uassert.PanicsContains(t, cur, "order waiting on the other side", func() { openMarket(u, "NVDA", true, 1_000000, 50_000000) })
	testing.SetRealm(testing.NewUserRealm(u))
	CancelOrder(cross(cur), limit)
	pos := openFilled(u, "NVDA", true, 1_000000, 50_000000, 100_000000)
	uassert.PanicsContains(t, cur, "other side", func() { openMarket(u, "NVDA", false, 1_000000, 50_000000) })
	uassert.PanicsContains(t, cur, "holds the other side", func() {
		placePerp(u, "limit", "NVDA", false, 1_000000, 50_000000, 120_000000, 120_000000, maxLevOf("NVDA"))
	})
	closeFilled(u, pos, 100_000000)
	uassert.True(t, openFilled(u, "NVDA", false, 1_000000, 50_000000, 100_000000) > 0)
}

func TestFillOrderOnOnePriceDoesNotChangeEntries(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	oiLong["NVDA"] = 100000_000000
	a := trader(t, "v6-ord-a", 2000_000000)
	b := trader(t, "v6-ord-b", 2000_000000)
	oa := openMarket(a, "NVDA", true, 10_000000, 1000_000000)
	ob := openMarket(b, "NVDA", true, 10_000000, 1000_000000)
	testing.SkipHeights(requestLag/5 + 1)
	push(cur, keeper("v6-ord-k"), "NVDA:100000000", time.Now().Unix())
	pb := fillOrder(ob)
	pa := fillOrder(oa)
	uassert.Equal(t, mustPerp(pa).entry, mustPerp(pb).entry)
}

func TestPoolExitPaysTheSameShareOfTheFreeReserve(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	first := trader(t, "v6-lp-first", 1000_000000)
	last := trader(t, "v6-lp-last", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(first))
	sa := PoolDeposit(cross(cur), 1000_000000)
	testing.SetRealm(testing.NewUserRealm(last))
	sb := PoolDeposit(cross(cur), 1000_000000)
	usdLedger.Burn(deskAddr, 1200_000000)
	uassert.Equal(t, int64(400_000000), PoolWithdrawableOf(first))
	testing.SetRealm(testing.NewUserRealm(first))
	uassert.AbortsContains(t, cur, "minimum", func() { PoolWithdraw(cross(cur), sa, 1000_000000) })
	gotA := PoolWithdraw(cross(cur), sa, 400_000000)
	testing.SetRealm(testing.NewUserRealm(last))
	gotB := PoolWithdraw(cross(cur), sb, 0)
	uassert.Equal(t, gotA, gotB)
}

func TestSplittingAnOrderOnOnePricePaysTheSameImpact(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("NVDA", 100_000000)
	a := trader(t, "v6-split-a", 20000_000000)
	b := trader(t, "v6-split-b", 20000_000000)
	a1 := openMarket(a, "NVDA", true, 200_000000, 4000_000000)
	a2 := openMarket(a, "NVDA", true, 200_000000, 4000_000000)
	b1 := openMarket(b, "NVDA", true, 400_000000, 8000_000000)
	testing.SkipHeights(requestLag/5 + 1)
	push(cur, keeper("v6-split-k"), "NVDA:100000000", time.Now().Unix())
	pa1, pa2, pb := mustPerp(fillOrder(a1)), mustPerp(fillOrder(a2)), mustPerp(fillOrder(b1))
	uassert.True(t, pa2.entry > pa1.entry)
	avg := (pa1.entry + pa2.entry) / 2
	if d := avg - pb.entry; d > 1 || d < -1 {
		t.Fatalf("split average %d vs one order %d", avg, pb.entry)
	}
}

func TestPoolWithdrawRefusesToPayNothing(cur realm, t *testing.T) {
	reset()
	lp := trader(t, "v6-lp-zero", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	sh := PoolDeposit(cross(cur), 1000_000000)
	usdLedger.Burn(deskAddr, 1000_000000)
	uassert.AbortsContains(t, cur, "nothing can be withdrawn", func() { PoolWithdraw(cross(cur), sh, 0) })
	uassert.Equal(t, sh, poolBals[lp])
}
