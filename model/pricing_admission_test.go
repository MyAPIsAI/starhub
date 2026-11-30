package model

import (
	"context"
	"errors"
	"testing"

	"gorm.io/gorm"
	"starhub/common"
	"starhub/setting"
)

func failIdentifierReload(t *testing.T) func() {
	t.Helper()
	committed := false
	DB.Callback().Create().After("gorm:create").Register("pricing-test:commit", func(tx *gorm.DB) {
		if tx.Statement.Table == "model_identifier_changes" {
			committed = true
		}
	})
	DB.Callback().Query().Before("gorm:query").Register("pricing-test:reload", func(tx *gorm.DB) {
		_, hasWhere := tx.Statement.Clauses["WHERE"]
		if committed && tx.Statement.Table == "options" && !hasWhere {
			tx.AddError(errors.New("fixture reload unavailable"))
		}
	})
	cleanup := func() {
		DB.Callback().Create().Remove("pricing-test:commit")
		DB.Callback().Query().Remove("pricing-test:reload")
	}
	t.Cleanup(cleanup)
	return cleanup
}

func TestModelIdentifierReloadFailureFencesMoneyAndRecovers(t *testing.T) {
	identifierFixture(t)
	ctx := context.Background()
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	oldVersion := setting.CurrentPricingVersion()
	user, token := newBillingUser(t, 1000)
	if err := ReservePricedQuota(user.ID, token.ID, false, 100, []PricingRequirement{{Model: "corrected", Version: oldVersion}}, "n2:before-publication"); !errors.Is(err, ErrNoChannel) {
		t.Fatalf("unknown target admission: %v", err)
	}
	// A request admitted before migration retains its own settlement contract.
	if err := ReservePricedQuota(user.ID, token.ID, false, 100, []PricingRequirement{{Model: "typo", Version: oldVersion}}, "n2:old-admitted"); err != nil {
		t.Fatal(err)
	}
	plan, err := PreviewModelIdentifier(ctx, "typo", "corrected")
	if err != nil {
		t.Fatal(err)
	}
	restore := failIdentifierReload(t)
	result, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1)
	if err != nil || !result.Committed || !result.ReloadPending || result.PricingReady || result.PricingVersion <= oldVersion {
		t.Fatalf("receipt: %+v %v", result, err)
	}
	if err := EnsureModelPricing(ctx, []string{"corrected"}); !errors.Is(err, ErrPricingNotReady) {
		t.Fatalf("stale process warmed despite failure: %v", err)
	}
	for _, version := range []int64{oldVersion, 0} {
		if err := ReservePricedQuota(user.ID, token.ID, false, 100, []PricingRequirement{{Model: "corrected", Version: version}}, "n2:stale"); !errors.Is(err, ErrPricingNotReady) {
			t.Fatalf("stale price admitted: %v", err)
		}
	}
	var count int64
	if err := DB.Model(&QuotaReservation{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("unexpected holds: %d %v", count, err)
	}
	entry := &Log{Model: "typo", PriceVersion: oldVersion, QuotaReservationID: "n2:old-admitted", AmountUnit: common.MoneyUnitNano}
	if err := SettleQuota(user.ID, token.ID, false, -99, 1, entry); err != nil {
		t.Fatal(err)
	}
	if entry.PriceVersion != oldVersion || entry.Model != "typo" {
		t.Fatal("old admission repriced")
	}
	restore()
	if err := EnsureModelPricing(ctx, []string{"corrected"}); err != nil {
		t.Fatal(err)
	}
	if setting.ModelRatioValue("corrected") != 2 {
		t.Fatal("wrong recovered price")
	}
	// Even after warming, a snapshot captured earlier must still be refused.
	if err := ReservePricedQuota(user.ID, token.ID, false, 100, []PricingRequirement{{Model: "corrected", Version: oldVersion}}, "n2:late-stale"); !errors.Is(err, ErrPricingNotReady) {
		t.Fatalf("late stale snapshot: %v", err)
	}
	if err := ReservePricedQuota(user.ID, token.ID, false, 100, []PricingRequirement{{Model: "corrected", Version: setting.CurrentPricingVersion()}}, "n2:recovered"); err != nil {
		t.Fatal(err)
	}
	version, _ := OptionVersion()
	retry, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1)
	if err != nil || !retry.Committed || !retry.PricingReady || retry.ReloadPending || retry.PricingVersion != result.PricingVersion {
		t.Fatalf("retry: %+v %v", retry, err)
	}
	latest, _ := OptionVersion()
	if latest != version {
		t.Fatal("receipt retry rewrote pricing")
	}
	// A process with stale in-memory prices can recover from the durable floor.
	setting.ResetAllToDefaults()
	if err := EnsureModelPricing(ctx, []string{"corrected"}); err != nil || setting.ModelRatioValue("corrected") != 2 {
		t.Fatalf("restart recovery: %v", err)
	}
	if err := VerifyMoneyLedger(user.ID); err != nil {
		t.Fatal(err)
	}
}
