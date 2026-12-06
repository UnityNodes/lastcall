package lastcall

import (
	"strings"
	"testing"

	"gno.land/p/nt/uassert/v0"
	"gno.land/p/nt/ufmt/v0"
)

func TestAnAccountCannotWaitOnBothSidesOfAMarket(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v8-both", 100000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	big := OpenPerp(cross(cur), "NVDA", true, 400_000000, 4000_000000)
	uassert.PanicsContains(t, cur, "order waiting on the other side", func() {
		openMarket(u, "NVDA", false, 1000, 1_000000)
	})
	uassert.PanicsContains(t, cur, "order waiting on the other side", func() {
		placePerp(u, "limit", "NVDA", false, 1_000000, 100_000000, 120_000000, 120_000000, openLevOf("NVDA"))
	})
	next("NVDA", 99_000000)
	uassert.Equal(t, uint64(1), fillOrder(big))
	openMarket(u, "NVDA", true, 1_000000, 100_000000)
}

func TestTheOtherSideIsFreeOnceTheOrderIsGone(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	quote("MSFT", 400_000000)
	u := trader(t, "v8-free", 1000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	id := PlaceLimit(cross(cur), "NVDA", true, 1_000000, 50_000000, 80_000000)
	CancelOrder(cross(cur), id)
	openMarket(u, "NVDA", false, 1_000000, 50_000000)
	openMarket(u, "MSFT", true, 1_000000, 500_000000)
	openMarket(u, "MSFT", true, 100000, 50_000000)
	uassert.PanicsContains(t, cur, "order waiting on the other side", func() { openMarket(u, "MSFT", false, 100000, 50_000000) })
	openMarket(u, "NVDA", false, 100000, 5_000000)
}

func TestAnAccountHasAtMostFiveOrdersWaiting(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v8-cap", 10000_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	ids := []uint64{}
	for i := 0; i < maxPendingOrders; i++ {
		ids = append(ids, PlaceLimit(cross(cur), "NVDA", true, 1_000000, 50_000000, int64(80_000000-i*1_000000)))
	}
	uassert.PanicsContains(t, cur, "orders waiting", func() {
		placePerp(u, "limit", "NVDA", true, 1_000000, 50_000000, 70_000000, 70_000000, openLevOf("NVDA"))
	})
	CancelOrder(cross(cur), ids[0])
	PlaceLimit(cross(cur), "NVDA", true, 1_000000, 50_000000, 70_000000)
	uassert.Equal(t, maxPendingOrders, pendingCount(u))
}

func TestFillOrdersFillsEveryReadyOrderInOneCall(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("NVDA", 100_000000)
	ids := []string{}
	for i := 0; i < 20; i++ {
		u := trader(t, ufmt.Sprintf("v8-batch-%d", i), 100_000000)
		ids = append(ids, ufmt.Sprintf("%d", openMarket(u, "NVDA", i%2 == 0, 100000, 5_000000)))
	}
	w := trader(t, "v8-batch-limit", 100_000000)
	testing.SetRealm(testing.NewUserRealm(w))
	lim := PlaceLimit(cross(cur), "NVDA", true, 100000, 5_000000, 50_000000)
	ids = append(ids, ufmt.Sprintf("%d", lim), "999", ids[0])
	uassert.Equal(t, 0, FillOrders(cross(cur), strings.Join(ids, ";")))
	next("NVDA", 100_000000)
	uassert.Equal(t, 20, FillOrders(cross(cur), strings.Join(ids, ";")))
	for _, id := range ids[:20] {
		if !strings.HasPrefix(OrderStatus(parseID(id)), "filled:") {
			t.Fatalf("order %s: %s", id, OrderStatus(parseID(id)))
		}
	}
	uassert.Equal(t, "pending", OrderStatus(lim))
}

func TestFillOrdersRefundsOrdersThatMissedThePrice(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 100000_000000)
	quote("NVDA", 100_000000)
	u := trader(t, "v8-missed", 200_000000)
	id := openMarket(u, "NVDA", true, 1_000000, 50_000000)
	next("NVDA", 101_000000)
	next("NVDA", 99_000000)
	testing.SetRealm(testing.NewUserRealm(u))
	uassert.Equal(t, 1, FillOrders(cross(cur), ufmt.Sprintf("%d", id)))
	uassert.Equal(t, "refunded:missed the next price", OrderStatus(id))
	uassert.Equal(t, int64(200_000000), BalanceUSD(u))
}

func TestFillClosesClosesEveryRequestInOneCall(cur realm, t *testing.T) {
	reset()
	usdLedger.Mint(deskAddr, 1000000_000000)
	quote("NVDA", 100_000000)
	ids := []string{}
	owners := []address{}
	for i := 0; i < 10; i++ {
		u := trader(t, ufmt.Sprintf("v8-close-%d", i), 100_000000)
		owners = append(owners, u)
		ids = append(ids, ufmt.Sprintf("%d", openFilled(u, "NVDA", true, 100000, 5_000000, 100_000000)))
	}
	for i, id := range ids {
		requestClose(owners[i], parseID(id), 0)
	}
	uassert.Equal(t, 0, FillCloses(cross(cur), strings.Join(ids, ";")))
	next("NVDA", 101_000000)
	uassert.Equal(t, 10, FillCloses(cross(cur), strings.Join(append(ids, "777"), ";")))
	for _, u := range owners {
		uassert.Equal(t, "", PerpsOf(u))
	}
}

func TestABatchHasAtMost25Ids(cur realm, t *testing.T) {
	reset()
	ids := []string{}
	for i := 0; i <= maxBatch; i++ {
		ids = append(ids, ufmt.Sprintf("%d", i+1))
	}
	uassert.PanicsContains(t, cur, "at most 25 ids", func() { batchIDs(strings.Join(ids, ";")) })
	uassert.PanicsContains(t, cur, "bad id", func() { batchIDs("1;x") })
	uassert.Equal(t, 0, len(batchIDs("")))
}

func parseID(s string) uint64 {
	var n uint64
	for _, c := range s {
		n = n*10 + uint64(c-'0')
	}
	return n
}
