package vitadesk8

import "testing"

// Cost basis keeps the average per share across partial sells.
func TestReduceCostKeepsAverage(t *testing.T) {
	o := address("g1costtest")
	tk := "ZZC"
	delete(spotCost, costKey{o, tk})

	addCost(o, tk, 300000000) // paid $300 total for 2 shares
	// sell 1 of the 2 shares held: half the cost comes off, average unchanged.
	reduceCost(o, tk, 1000000, 2000000)
	if got := spotCost[costKey{o, tk}]; got != 150000000 {
		t.Fatalf("cost after selling half: got %d want 150000000", got)
	}
	// sell the last share: cost goes to zero.
	reduceCost(o, tk, 1000000, 1000000)
	if got := spotCost[costKey{o, tk}]; got != 0 {
		t.Fatalf("cost after full sell: got %d want 0", got)
	}
	// selling from a zero/empty position is a no-op, never negative.
	reduceCost(o, tk, 1000000, 0)
	if got := spotCost[costKey{o, tk}]; got != 0 {
		t.Fatalf("reduce on empty: got %d want 0", got)
	}
}
