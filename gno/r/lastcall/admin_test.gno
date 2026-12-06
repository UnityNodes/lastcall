package lastcall

import (
	"strings"
	"testing"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

func TestOnlyAdminChangesRolesAndRisk(cur realm, t *testing.T) {
	reset()
	quote("NVDA", 100_000000)
	saved := admin
	admin = testutils.TestAddress("admin")
	k := testutils.TestAddress("new-keeper")

	testing.SetRealm(testing.NewUserRealm(k))
	uassert.AbortsContains(t, cur, "admin only", func() { AddUpdater(cross(cur), k) })
	uassert.AbortsContains(t, cur, "admin only", func() { RemoveUpdater(cross(cur), admin) })
	uassert.AbortsContains(t, cur, "admin only", func() { SetQuorum(cross(cur), 1) })
	uassert.AbortsContains(t, cur, "admin only", func() { SetMaxLev(cross(cur), "NVDA", 2) })
	uassert.AbortsContains(t, cur, "admin only", func() { SetOICap(cross(cur), "NVDA", 1) })
	uassert.AbortsContains(t, cur, "admin only", func() { SetAdmin(cross(cur), k) })

	testing.SetRealm(testing.NewUserRealm(admin))
	updaters = []address{admin}
	AddUpdater(cross(cur), k)
	uassert.AbortsContains(t, cur, "already", func() { AddUpdater(cross(cur), k) })
	uassert.AbortsContains(t, cur, "out of range", func() { SetQuorum(cross(cur), 3) })
	SetQuorum(cross(cur), 2)
	uassert.AbortsContains(t, cur, "lower the quorum", func() { RemoveUpdater(cross(cur), admin) })
	SetQuorum(cross(cur), 1)
	RemoveUpdater(cross(cur), admin)
	uassert.Equal(t, k.String(), Updaters())
	uassert.AbortsContains(t, cur, "out of range", func() { SetMaxLev(cross(cur), "NVDA", maxLeverage+1) })
	SetMaxLev(cross(cur), "NVDA", 3)
	SetOICap(cross(cur), "NVDA", 5_000_000000)
	uassert.Equal(t, "0,0,5000000000,3", OIOf("NVDA"))
	SetMaxLev(cross(cur), "NVDA", 0)
	SetOICap(cross(cur), "NVDA", 0)
	uassert.True(t, strings.HasSuffix(OIOf("NVDA"), ",10"))

	testing.SetRealm(testing.NewUserRealm(k))
	uassert.AbortsContains(t, cur, "admin only", func() { SetAdmin(cross(cur), k) })
	admin = saved
}

func TestUpdaterCannotActAsAdmin(cur realm, t *testing.T) {
	reset()
	saved := admin
	admin = testutils.TestAddress("admin")
	k := keeper("keeper")
	testing.SetRealm(testing.NewUserRealm(k))
	uassert.AbortsContains(t, cur, "admin only", func() { SeedUSD(cross(cur), 1) })
	uassert.AbortsContains(t, cur, "admin only", func() { AddUpdater(cross(cur), k) })
	testing.SetRealm(testing.NewUserRealm(admin))
	uassert.AbortsContains(t, cur, "updater only", func() { SetMarketOpen(cross(cur), false) })
	admin = saved
}
