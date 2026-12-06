package lastcall

import (
	"strings"
	"testing"
	"time"

	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/ufmt/v0"
)

const daySkip = feeStreamSec/5 + 1

func TestPoolShareCannotBeInflated(cur realm, t *testing.T) {
	reset()
	attacker := trader(t, "inflator", 2000_000000)
	victim := trader(t, "victim", 2000_000000)
	testing.SetRealm(testing.NewUserRealm(attacker))
	PoolDeposit(cross(cur), 1_000000)
	uassert.AbortsContains(t, cur, "0.1 share", func() { PoolWithdraw(cross(cur), 999999, 0) })
	PoolWithdraw(cross(cur), 900000, 0)
	poolAssets += 1002_000000
	usdLedger.Mint(deskAddr, 1002_000000)
	testing.SetRealm(testing.NewUserRealm(victim))
	got := PoolDeposit(cross(cur), 1999_000000)
	if worth := mulDiv(got, poolAssets, poolShares); worth < 1999_000000-20000 {
		t.Fatalf("victim lost to rounding: worth %d", worth)
	}
}

func TestPoolCannotTakeEscrowAndWinnerCannotEither(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	lp := trader(t, "esc-lp", 1000_000000)
	maker := trader(t, "esc-maker", 600_000000)
	winner := trader(t, "esc-winner", 101_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	shares := PoolDeposit(cross(cur), 1000_000000)
	testing.SetRealm(testing.NewUserRealm(maker))
	order := PlaceLimit(cross(cur), "NVDA", true, 10_000000, 500_000000, 90_000000)
	testing.SetRealm(testing.NewUserRealm(winner))
	pos := openFilled(winner, "NVDA", true, 10_000000, 100_000000, 100_000000)
	closeFilled(winner, pos, 200_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	uassert.AbortsContains(t, cur, "minimum", func() { PoolWithdraw(cross(cur), shares, 1000_000000) })
	testing.SetRealm(testing.NewUserRealm(maker))
	CancelOrder(cross(cur), order)
	if got := BalanceUSD(maker); got != 600_000000 {
		t.Fatalf("maker escrow not whole: %d", got)
	}
	if LockedUSD() != 0 {
		t.Fatalf("locked left over: %d", LockedUSD())
	}
}

func TestProfitComesOnlyFromFreeReserve(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	other := trader(t, "cap-other", 200_000000)
	winner := trader(t, "cap-winner", 101_000000)
	testing.SetRealm(testing.NewUserRealm(other))
	order := PlaceLimit(cross(cur), "NVDA", true, 10_000000, 150_000000, 90_000000)
	testing.SetRealm(testing.NewUserRealm(winner))
	pos := openFilled(winner, "NVDA", true, 10_000000, 100_000000, 100_000000)
	requestClose(winner, pos, 0)
	next("NVDA", 200_000000)
	uassert.AbortsContains(t, cur, "in full", func() { FillClose(cross(cur), pos) })
	uassert.Equal(t, "", ReadyCloses(0, 10))
	testing.SetRealm(testing.NewUserRealm(other))
	CancelOrder(cross(cur), order)
	if got := BalanceUSD(other); got != 200_000000 {
		t.Fatalf("escrow was spent: %d", got)
	}
	usdLedger.Mint(deskAddr, 1000_000000)
	uassert.Equal(t, ufmt.Sprintf("%d", pos), ReadyCloses(0, 10))
	FillClose(cross(cur), pos)
	if got := BalanceUSD(winner); got < 1000_000000 {
		t.Fatalf("winner should be paid in full once the reserve can, got %d", got)
	}
}

func TestSpotSellCannotSpendMargin(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	spot := trader(t, "sell-spot", 200_000000)
	other := trader(t, "sell-other", 200_000000)
	testing.SetRealm(testing.NewUserRealm(spot))
	buy := Buy(cross(cur), "NVDA", 1_000000)
	testing.SetRealm(testing.NewUserRealm(other))
	open := OpenPerp(cross(cur), "NVDA", true, 1_000000, 100_000000)
	next("NVDA", 100_000000)
	FillOrder(cross(cur), buy)
	FillOrder(cross(cur), open)
	quote("NVDA", 150_000000)
	testing.SetRealm(testing.NewUserRealm(spot))
	uassert.AbortsContains(t, cur, "cannot cover", func() { Sell(cross(cur), "NVDA", 1_000000) })
}

func TestShortLimitPaysFeeOnWhatFilled(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	oiCapOv["NVDA"] = acctOIDivisor * 300000_000000
	defer delete(oiCapOv, "NVDA")
	lp := trader(t, "evade-lp", 100_000000)
	u := trader(t, "evade", 30000_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	PoolDeposit(cross(cur), 100_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", false, 10000_000000, 25000_000000, 1)
	next("NVDA", 100_000000)
	p := mustPerp(FillOrder(cross(cur), id))
	notional := notionalMicroUSD(100_000000, p.size)
	fee := mulDiv(notional, perpFeeBps, bpsDenom)
	if poolFeesAll != fee || fee < 240_000000 {
		t.Fatalf("fee collected %d, owed %d", poolFeesAll, fee)
	}
	if notional > p.margin*maxLeverage || LockedUSD() != p.margin {
		t.Fatalf("notional %d margin %d locked %d", notional, p.margin, LockedUSD())
	}
}

func TestLongLimitRefundsUnusedFee(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "refund", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", true, 10_000000, 200_000000, 100_000000)
	next("NVDA", 50_000000)
	FillOrder(cross(cur), id)
	if got, want := BalanceUSD(u), int64(1000_000000-200_000000-500000); got != want {
		t.Fatalf("balance %d want %d", got, want)
	}
}

func TestLimitNeverFillsPastItsPrice(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	oiLong["NVDA"] = 200_000_000000
	u := trader(t, "skewed", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", true, 1_000000, 20_000000, 100_000000)
	next("NVDA", 100_000000)
	uassert.AbortsContains(t, cur, "skew", func() { FillOrder(cross(cur), id) })
	next("NVDA", 99_000000)
	if p := mustPerp(FillOrder(cross(cur), id)); p.entry > 100_000000 {
		t.Fatalf("entry past limit: %d", p.entry)
	}
}

func TestSmallestLimitStillFills(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "tiny", 10_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", false, 100000, 1_000000, 20_000000)
	next("NVDA", 100_000000)
	FillOrder(cross(cur), id)
}

func TestLimitNeedsAQuote(cur realm, t *testing.T) {
	reset()
	u := trader(t, "early", 100_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	uassert.AbortsContains(t, cur, "no price", func() { PlaceLimit(cross(cur), "NVDA", true, 100000, 5_000000, 100_000000) })
}

func TestFeesReachTheShareOverADay(cur realm, t *testing.T) {
	reset()
	lp := trader(t, "stream-lp", 1000_000000)
	late := trader(t, "stream-late", 999000_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	PoolDeposit(cross(cur), 1000_000000)
	usdLedger.Mint(deskAddr, 100_000000)
	accrueFee(100_000000)
	testing.SetRealm(testing.NewUserRealm(late))
	got := PoolDeposit(cross(cur), 999000_000000)
	if paid := PoolWithdraw(cross(cur), got, 0); paid > 999000_000000 {
		t.Fatalf("late depositor took fees: %d", paid-999000_000000)
	}
	testing.SkipHeights(daySkip)
	if got := PoolSharePrice(); got != 1_100000 {
		t.Fatalf("share price after a day: %d", got)
	}
}

func TestBorrowFeeMakesPositionLiquidatable(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "stale-pos", 200_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := openFilled(u, "NVDA", true, 10_000000, 100_000000, 100_000000)
	if AllLiquidatable(0, 10) != "" {
		t.Fatalf("fresh position listed")
	}
	mustPerp(id).openTime = time.Now().Unix() - 2*secondsYear
	if AllLiquidatable(0, 10) == "" {
		t.Fatalf("position eaten by borrow fee not listed")
	}
	Liquidate(cross(cur), id)
}

func TestKeeperListsArePagedOverOpenItems(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	u := trader(t, "pager", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	ids := []uint64{}
	for i := 0; i < 4; i++ {
		id := openFilled(u, "NVDA", true, 1_000000, 20_000000, 100_000000)
		SetStops(cross(cur), id, 90_000000, 0)
		ids = append(ids, id)
	}
	closeFilled(u, ids[0], 100_000000)
	if OpenPerpCount() != 3 {
		t.Fatalf("count %d", OpenPerpCount())
	}
	if ReadyStops(0, 10) != "" {
		t.Fatalf("stops listed before they were reached")
	}
	next("NVDA", 89_000000)
	if n := len(strings.Split(ReadyStops(0, 2), ";")); n != 2 {
		t.Fatalf("first page %d", n)
	}
	if n := len(strings.Split(ReadyStops(2, 2), ";")); n != 1 {
		t.Fatalf("second page %d", n)
	}
	PlaceLimit(cross(cur), "NVDA", true, 1_000000, 20_000000, 80_000000)
	if OrderCount() != 1 || OrdersOf(u) == "" || ReadyOrders(0, 10) != "" {
		t.Fatalf("orders %d %q %q", OrderCount(), OrdersOf(u), ReadyOrders(0, 10))
	}
}

func TestLastCallAtIsTheLastTradableSecond(t *testing.T) {
	reset()
	if LastCallAt("NVDA") != 0 {
		t.Fatalf("no quote yet")
	}
	quote("NVDA", 100_000000)
	if got := LastCallAt("NVDA"); got != time.Now().Unix()+maxPriceAge {
		t.Fatalf("deadline %d", got)
	}
}

func TestStopWaitsUntilTheReserveCanPayIt(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	lp := trader(t, "stop-lp", 1000_000000)
	winner := trader(t, "stop-winner", 101_000000)
	stranger := trader(t, "stop-stranger", 1_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	shares := PoolDeposit(cross(cur), 1000_000000)
	testing.SetRealm(testing.NewUserRealm(winner))
	pos := openFilled(winner, "NVDA", true, 10_000000, 100_000000, 100_000000)
	SetStops(cross(cur), pos, 0, 150_000000)
	next("NVDA", 150_000000)
	testing.SetRealm(testing.NewUserRealm(lp))
	PoolWithdraw(cross(cur), shares, 0)
	if !payable(mustPerp(pos), mustPerp(pos).size, 150_000000) {
		t.Fatal("the LP left with the winner's profit")
	}
	free := freeReserve()
	usdLedger.Burn(deskAddr, free)
	testing.SetRealm(testing.NewUserRealm(stranger))
	uassert.AbortsContains(t, cur, "in full", func() { TriggerStop(cross(cur), pos) })
	usdLedger.Mint(deskAddr, free)
	TriggerStop(cross(cur), pos)
	if got := BalanceUSD(winner); got < 590_000000 {
		t.Fatalf("winner was not paid in full: %d", got)
	}
}

func TestDepositsPauseWhilePoolIsUnderWater(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	first := trader(t, "under-first", 1000_000000)
	second := trader(t, "under-second", 1000_000000)
	winner := trader(t, "under-winner", 101_000000)
	testing.SetRealm(testing.NewUserRealm(first))
	PoolDeposit(cross(cur), 1000_000000)
	testing.SetRealm(testing.NewUserRealm(winner))
	pos := openFilled(winner, "NVDA", true, 10_000000, 100_000000, 100_000000)
	closeFilled(winner, pos, 200_000000)
	testing.SetRealm(testing.NewUserRealm(second))
	uassert.AbortsContains(t, cur, "under water", func() { PoolDeposit(cross(cur), 1000_000000) })
	if got := BalanceUSD(second); got != 1000_000000 {
		t.Fatalf("deposit moved money: %d", got)
	}
}
