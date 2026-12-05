package vitadesk8

import "testing"

func TestMarketOpenFlag(t *testing.T) {
	saved := marketOpen
	marketOpen = false
	if IsMarketOpen() {
		t.Fatal("IsMarketOpen should be false when the market is closed")
	}
	marketOpen = true
	if !IsMarketOpen() {
		t.Fatal("IsMarketOpen should be true when the market is open")
	}
	marketOpen = saved
}
