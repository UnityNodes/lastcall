package lastcall

import "testing"

// stopReady fires on the correct side for longs and shorts, and never when unset.
func TestStopReady(t *testing.T) {
	long := &perp{isLong: true, stopLoss: 90000000, takeProfit: 110000000}
	if !stopReady(long, 90000000) || !stopReady(long, 89000000) {
		t.Fatalf("long SL should trigger at/below stop")
	}
	if !stopReady(long, 110000000) || !stopReady(long, 120000000) {
		t.Fatalf("long TP should trigger at/above target")
	}
	if stopReady(long, 100000000) {
		t.Fatalf("long should not trigger between SL and TP")
	}

	short := &perp{isLong: false, stopLoss: 110000000, takeProfit: 90000000}
	if !stopReady(short, 110000000) || !stopReady(short, 120000000) {
		t.Fatalf("short SL should trigger at/above stop")
	}
	if !stopReady(short, 90000000) || !stopReady(short, 80000000) {
		t.Fatalf("short TP should trigger at/below target")
	}
	if stopReady(short, 100000000) {
		t.Fatalf("short should not trigger between")
	}

	none := &perp{isLong: true}
	if stopReady(none, 1) || stopReady(none, 1000000000) {
		t.Fatalf("no stops set should never be ready")
	}
}

// validateStops rejects prices that sit on the wrong side of the mark.
func TestValidateStops(t *testing.T) {
	prices["ZZT"] = Price{Value: 100000000} // $100 mark
	long := &perp{isLong: true, ticker: "ZZT"}
	mustNotPanic(t, func() { validateStops(long, 90000000, 110000000) })
	mustPanic(t, func() { validateStops(long, 110000000, 0) }) // SL above mark
	mustPanic(t, func() { validateStops(long, 0, 90000000) })  // TP below mark
	mustNotPanic(t, func() { validateStops(long, 0, 0) })      // clearing both

	short := &perp{isLong: false, ticker: "ZZT"}
	mustNotPanic(t, func() { validateStops(short, 110000000, 90000000) })
	mustPanic(t, func() { validateStops(short, 90000000, 0) })  // short SL below mark
	mustPanic(t, func() { validateStops(short, 0, 110000000) }) // short TP above mark
}

func mustPanic(t *testing.T, f func()) {
	defer func() {
		if recover() == nil {
			t.Fatalf("expected panic, got none")
		}
	}()
	f()
}

func mustNotPanic(t *testing.T, f func()) {
	defer func() {
		if r := recover(); r != nil {
			t.Fatalf("unexpected panic: %v", r)
		}
	}()
	f()
}
