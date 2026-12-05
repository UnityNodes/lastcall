package lastcall

import "testing"

func TestMulDivWideProduct(t *testing.T) {
	if got := mulDiv(9_000000_000000, 9_000000_000000, 9_000000_000000); got != 9_000000_000000 {
		t.Fatalf("wide product: got %d", got)
	}
	if got := mulDiv(7, 3, 2); got != 10 {
		t.Fatalf("floor: got %d", got)
	}
}
