package model

import (
	"context"
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"starhub/setting"
	"testing"
)

func TestIdentifierBackfillFailureReportsAppliedPricingSeparately(t *testing.T) {
	ch := identifierFixture(t)
	ch.Models = "gpt-4o,other"
	if err := UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	plan, err := PreviewModelIdentifier(context.Background(), "gpt-4o", "renamed-builtin")
	if err != nil {
		t.Fatal(err)
	}
	committed := false
	DB.Callback().Create().After("gorm:create").Register("pricing-test:backfill-commit", func(tx *gorm.DB) {
		if tx.Statement.Table == "model_identifier_changes" {
			// Simulate an older persisted map that still needs default backfill.
			work := tx.Session(&gorm.Session{NewDB: true})
			var option Option
			if err := work.Where(map[string]any{"key": setting.OptionKeyModelRatio}).First(&option).Error; err != nil {
				tx.AddError(err)
				return
			}
			var prices map[string]json.RawMessage
			if err := json.Unmarshal([]byte(option.Value), &prices); err != nil {
				tx.AddError(err)
				return
			}
			delete(prices, "gpt-4o")
			raw, _ := json.Marshal(prices)
			if err := work.Model(&Option{}).Where(map[string]any{"key": setting.OptionKeyModelRatio}).UpdateColumn("value", string(raw)).Error; err != nil {
				tx.AddError(err)
				return
			}
			committed = true
		}
	})
	DB.Callback().Create().Before("gorm:create").Register("pricing-test:backfill", func(tx *gorm.DB) {
		if committed && tx.Statement.Table == "options" {
			tx.AddError(errors.New("fixture backfill unavailable"))
		}
	})
	defer DB.Callback().Create().Remove("pricing-test:backfill-commit")
	defer DB.Callback().Create().Remove("pricing-test:backfill")
	result, err := CorrectModelIdentifier(context.Background(), "gpt-4o", "renamed-builtin", plan.Digest, 1)
	if err != nil || !result.Committed || !result.PricingReady || !result.ReloadPending || result.LoadedVersion >= result.PricingVersion || result.ActivePricingVersion < result.PricingVersion {
		t.Fatalf("applied versus synchronized status: %+v %v", result, err)
	}
	if err := EnsureModelPricing(context.Background(), []string{"renamed-builtin"}); err != nil {
		t.Fatal(err)
	}
}
