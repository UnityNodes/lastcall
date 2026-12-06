package lastcall

import "testing"

func TestOICapsAndLeverage(t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	if oiCap("NVDA") != defaultOICap {
		t.Fatalf("default cap: got %d want %d", oiCap("NVDA"), defaultOICap)
	}
	if maxLevOf("NVDA") != maxLeverage {
		t.Fatalf("default maxLev: got %d want %d", maxLevOf("NVDA"), maxLeverage)
	}

	// per-market overrides (override may only lower leverage)
	oiCapOv["NVDA"] = 100_000000
	maxLevOv["NVDA"] = 5
	if oiCap("NVDA") != 100_000000 {
		t.Fatalf("cap override: got %d", oiCap("NVDA"))
	}
	if maxLevOf("NVDA") != 5 {
		t.Fatalf("lev override: got %d", maxLevOf("NVDA"))
	}

	// long/short OI accounting, tracked separately, floored at 0
	oiLong["TSLA"], oiShort["TSLA"] = 0, 0
	addOI(admin, "TSLA", true, 50_000000)
	addOI(admin, "TSLA", false, 20_000000)
	if sideOI("TSLA", true) != 50_000000 || sideOI("TSLA", false) != 20_000000 {
		t.Fatalf("OI accounting: L=%d S=%d", sideOI("TSLA", true), sideOI("TSLA", false))
	}
	subOI(admin, "TSLA", true, 70_000000) // over-subtract clamps to 0, never negative
	if oiLong["TSLA"] != 0 {
		t.Fatalf("OI floor: got %d want 0", oiLong["TSLA"])
	}

	// OIOf wire format: oiLong,oiShort,cap,maxLev
	oiLong["AAPL"], oiShort["AAPL"] = 10, 20
	if got := OIOf("AAPL"); got != "10,20,250000000000,2" {
		t.Fatalf("OIOf before any price: got %q", got)
	}
	quote("AAPL", 100_000000)
	if got := OIOf("AAPL"); got != "10,20,250000000000,10" {
		t.Fatalf("OIOf: got %q", got)
	}

	// leave globals clean for the other tests
	delete(oiCapOv, "NVDA")
	delete(maxLevOv, "NVDA")
}

func TestSkewImpact(t *testing.T) {
	oiLong["MSFT"], oiShort["MSFT"] = 0, 0
	// balanced book, small trade -> ~0 impact
	if imp := skewImpactBps(admin, "MSFT", true, 100_000000); imp != 0 {
		t.Fatalf("balanced impact: got %d want 0", imp)
	}
	// long-heavy by $500k -> opening more long hits the +max (1.00%)
	oiLong["MSFT"] = 500_000_000000
	if imp := skewImpactBps(admin, "MSFT", true, 0); imp != 100 {
		t.Fatalf("deepen impact: got %d want 100", imp)
	}
	if imp := skewImpactBps(admin, "MSFT", false, 0); imp != 0 {
		t.Fatalf("balancing side pays no impact and gets no rebate: got %d", imp)
	}
	// a long fills higher and a short fills lower by the impact
	if e := skewEntry(100_000000, 100, true); e != 101_000000 {
		t.Fatalf("long skew entry: got %d want 101000000", e)
	}
	if e := skewEntry(100_000000, 100, false); e != 99_000000 {
		t.Fatalf("short skew entry: got %d want 99000000", e)
	}
	oiLong["MSFT"], oiShort["MSFT"] = 0, 0
}
