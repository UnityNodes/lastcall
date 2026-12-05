package lastcall

import (
	"strings"
	"testing"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

func TestOnlyAdminChangesRolesAndRisk(cur realm, t *testing.T) {
	reset()
	savedAdmin, savedUpdater := admin, updater
	admin = testutils.TestAddress("admin")
	keeper := testutils.TestAddress("new-keeper")

	testing.SetRealm(testing.NewUserRealm(keeper))
	uassert.AbortsContains(t, cur, "admin only", func() { SetUpdater(cross(cur), keeper) })
	uassert.AbortsContains(t, cur, "admin only", func() { SetMaxLev(cross(cur), "NVDA", 2) })
	uassert.AbortsContains(t, cur, "admin only", func() { SetOICap(cross(cur), "NVDA", 1) })
	uassert.AbortsContains(t, cur, "admin only", func() { SetAdmin(cross(cur), keeper) })

	testing.SetRealm(testing.NewUserRealm(admin))
	SetUpdater(cross(cur), keeper)
	uassert.Equal(t, keeper, Updater())
	uassert.AbortsContains(t, cur, "out of range", func() { SetMaxLev(cross(cur), "NVDA", maxLeverage+1) })
	SetMaxLev(cross(cur), "NVDA", 3)
	SetOICap(cross(cur), "NVDA", 5_000_000000)
	uassert.Equal(t, "0,0,5000000000,3", OIOf("NVDA"))
	SetMaxLev(cross(cur), "NVDA", 0)
	SetOICap(cross(cur), "NVDA", 0)
	uassert.True(t, strings.HasSuffix(OIOf("NVDA"), ",10"))

	testing.SetRealm(testing.NewUserRealm(keeper))
	uassert.AbortsContains(t, cur, "admin only", func() { SetAdmin(cross(cur), keeper) })
	admin, updater = savedAdmin, savedUpdater
}

func TestUpdaterCannotActAsAdmin(cur realm, t *testing.T) {
	reset()
	savedAdmin, savedUpdater := admin, updater
	admin = testutils.TestAddress("admin")
	updater = testutils.TestAddress("keeper")
	testing.SetRealm(testing.NewUserRealm(updater))
	uassert.AbortsContains(t, cur, "admin only", func() { SeedUSD(cross(cur), 1) })
	uassert.AbortsContains(t, cur, "admin only", func() { SetUpdater(cross(cur), updater) })
	testing.SetRealm(testing.NewUserRealm(admin))
	uassert.AbortsContains(t, cur, "updater only", func() { SetMarketOpen(cross(cur), false) })
	admin, updater = savedAdmin, savedUpdater
}
