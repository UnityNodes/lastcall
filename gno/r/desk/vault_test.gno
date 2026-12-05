package vitadesk8

import "testing"

// Share price and fee accrual, exercised directly on the pool state (deposits
// themselves move tUSD and need a caller context, covered on-chain).
func TestPoolSharePriceAndFees(t *testing.T) {
	poolShares, poolAssets, poolFeesAll = 0, 0, 0

	// empty pool reads $1.000000 per share
	if got := PoolSharePrice(); got != microUSD {
		t.Fatalf("empty share price: got %d want %d", got, microUSD)
	}

	// 100 tUSD in -> 100e6 shares, 100e6 assets, still $1.000000/share
	poolShares, poolAssets = 100_000000, 100_000000
	if got := PoolSharePrice(); got != microUSD {
		t.Fatalf("flat share price: got %d want %d", got, microUSD)
	}

	// fees before any LP would be ignored (poolShares>0 here, so they count)
	accrueFee(10_000000) // $10 of desk fees
	if poolAssets != 110_000000 {
		t.Fatalf("assets after fee: got %d want 110000000", poolAssets)
	}
	if got := PoolSharePrice(); got != 1_100000 { // $1.10 per share
		t.Fatalf("share price after fee: got %d want 1100000", got)
	}
	if poolFeesAll != 10_000000 {
		t.Fatalf("cumulative fees: got %d want 10000000", poolFeesAll)
	}

	// a holder of every share is worth the whole 110 tUSD pool
	addr := address("g1holder")
	poolBals[addr] = poolShares
	got := PoolOf(addr)
	if got != "100000000,110000000" {
		t.Fatalf("PoolOf: got %q want %q", got, "100000000,110000000")
	}

	// fees are not credited when the pool is empty
	poolShares, poolAssets, poolFeesAll = 0, 0, 0
	accrueFee(5_000000)
	if poolAssets != 0 || poolFeesAll != 0 {
		t.Fatalf("fee leaked into empty pool: assets %d fees %d", poolAssets, poolFeesAll)
	}
}
