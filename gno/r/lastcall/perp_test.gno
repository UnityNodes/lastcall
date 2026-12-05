package lastcall

import (
	"testing"
	"time"
)

// Pure perp maths: PnL sign and size, and the liquidation price in both
// directions.

func TestPerpPnL(t *testing.T) {
	// 1 share long from $190.42, mark $200.00 -> +$9.58.
	long := &perp{isLong: true, size: 1000000, entry: 190420000, margin: 19042000}
	if got := perpPnL(long, 200000000); got != 9580000 {
		t.Fatalf("long pnl: got %d want 9580000", got)
	}
	// same size short -> mirror image.
	short := &perp{isLong: false, size: 1000000, entry: 190420000, margin: 19042000}
	if got := perpPnL(short, 200000000); got != -9580000 {
		t.Fatalf("short pnl: got %d want -9580000", got)
	}
}

func TestPerpLiquidation(t *testing.T) {
	// 10x long ($19.042 margin on $190.42 notional): 10% maintenance means the
	// position liquidates once 90% of the margin is lost.
	long := &perp{isLong: true, size: 1000000, entry: 190420000, margin: 19042000, openTime: time.Now().Unix()}
	lp := liqPrice(long)
	if lp != 173282200 {
		t.Fatalf("long liq price: got %d want 173282200", lp)
	}
	if !liquidatable(long, lp) {
		t.Fatalf("long should be liquidatable at its liq price")
	}
	if liquidatable(long, lp+1000000) {
		t.Fatalf("long should not be liquidatable above its liq price")
	}
	// a short liquidates on the way up, symmetrically.
	short := &perp{isLong: false, size: 1000000, entry: 190420000, margin: 19042000, openTime: time.Now().Unix()}
	if got := liqPrice(short); got != 207557800 {
		t.Fatalf("short liq price: got %d want 207557800", got)
	}
	if !liquidatable(short, 207557800) {
		t.Fatalf("short should be liquidatable at its liq price")
	}
}

func TestHoldingFee(t *testing.T) {
	// $150 notional (1 share @ $150), opened at t=1000.
	p := &perp{entry: 150000000, size: 1000000, openTime: 1000}
	// held exactly one year at 10%/yr -> $15.00 = 15_000000 micro.
	if got := holdingFee(p, 1000+secondsYear); got != 15000000 {
		t.Fatalf("1y borrow fee: got %d want 15000000", got)
	}
	// half a year -> ~$7.50.
	if got := holdingFee(p, 1000+secondsYear/2); got != 7500000 {
		t.Fatalf("half-year borrow fee: got %d want 7500000", got)
	}
	// zero / negative elapsed -> no fee.
	if holdingFee(p, 1000) != 0 || holdingFee(p, 500) != 0 {
		t.Fatalf("non-positive elapsed should be 0")
	}
}

func TestPartialClose(t *testing.T) {
	// 2 shares long from $100, $20 margin (10x), mark $110, no time held (hold=0).
	p := &perp{isLong: true, size: 2000000, entry: 100000000, margin: 20000000, openTime: 0}
	// close 1 of the 2 shares.
	payout, fee, hold, marginSlice := sliceSettle(p, 1000000, 110000000, 0)
	if marginSlice != 10000000 { // half the margin
		t.Fatalf("marginSlice: got %d want 10000000", marginSlice)
	}
	if hold != 0 {
		t.Fatalf("hold should be 0 at now==openTime, got %d", hold)
	}
	if fee != 110000 { // 110_000000 * 10bps / 10000
		t.Fatalf("fee: got %d want 110000", fee)
	}
	// payout = marginSlice($10) + pnl($10) - fee($0.11) = $19.89
	if payout != 19890000 {
		t.Fatalf("payout: got %d want 19890000", payout)
	}
}
