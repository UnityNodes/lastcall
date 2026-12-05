package vitadesk8

import "testing"

func TestLimitReady(t *testing.T) {
	// a long fills at or below its limit price
	long := &limitOrder{isLong: true, limit: 150000000}
	if !limitReady(long, 149000000) {
		t.Fatal("long should trigger below the limit")
	}
	if !limitReady(long, 150000000) {
		t.Fatal("long should trigger at the limit")
	}
	if limitReady(long, 151000000) {
		t.Fatal("long should NOT trigger above the limit")
	}
	// a short fills at or above its limit price
	short := &limitOrder{isLong: false, limit: 150000000}
	if !limitReady(short, 151000000) {
		t.Fatal("short should trigger above the limit")
	}
	if !limitReady(short, 150000000) {
		t.Fatal("short should trigger at the limit")
	}
	if limitReady(short, 149000000) {
		t.Fatal("short should NOT trigger below the limit")
	}
}
