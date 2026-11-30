package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"testing"

	"starhub/setting"
)

func TestModelIdentifierReviewsBuiltinTargetPriceConflicts(t *testing.T) {
	identifierFixture(t)
	ctx := context.Background()
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	if _, found, err := GetModelMeta("gpt-4o"); err != nil || found {
		t.Fatalf("unexpected target: %v %v", found, err)
	}
	plan, err := PreviewModelIdentifier(ctx, "typo", "gpt-4o")
	if err != nil {
		t.Fatal(err)
	}
	if len(plan.PricingConflicts) != 2 || plan.PricingPolicy != IdentifierPreserveSourcePricing {
		t.Fatalf("unreviewed conflicts: %+v", plan)
	}
	before := groupConfigurationSnapshot(t)
	if _, err := CorrectModelIdentifier(ctx, "typo", "gpt-4o", plan.Digest, 1); !errors.Is(err, ErrModelIdentifierConflict) {
		t.Fatalf("missing explicit policy: %v", err)
	}
	if before != groupConfigurationSnapshot(t) {
		t.Fatal("rejected policy changed prices")
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "gpt-4o", plan.Digest, 1, IdentifierPreserveSourcePricing); err != nil {
		t.Fatal(err)
	}
	if setting.ModelRatioValue("gpt-4o") != 2 || setting.CompletionRatioValue("gpt-4o") != 4 {
		t.Fatal("source prices were not preserved")
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "gpt-4o", plan.Digest, 1, IdentifierPreserveSourcePricing); err != nil {
		t.Fatalf("receipt retry: %v", err)
	}
	var historical Log
	if err := DB.First(&historical, 10).Error; err != nil || historical.Model != "typo" || historical.BillingEvidence != "frozen" {
		t.Fatalf("history changed: %+v %v", historical, err)
	}
}

func identifierTokenWindow(name string) string {
	return fmt.Sprintf(`{%q:{"timezone":"UTC","windows":[{"id":"all","label":"All","days":[0,1,2,3,4,5,6],"start":"00:00","end":"24:00","prices":{"input_per_m":"2","output_per_m":"8","cache_read_per_m":"0.2","cache_write_per_m":"3","audio_input_per_m":"0","audio_output_per_m":"0"}}]}}`, name)
}

func TestModelIdentifierConflictPreservesSourceBillingMode(t *testing.T) {
	for _, sourceWindows := range []bool{false, true} {
		t.Run(fmt.Sprint(sourceWindows), func(t *testing.T) {
			identifierFixture(t)
			flat, windows := "typo", "gpt-4o"
			if sourceWindows {
				flat, windows = windows, flat
			}
			for key, value := range map[string]string{setting.OptionKeyModelPrice: fmt.Sprintf(`{%q:9}`, flat), setting.OptionKeyModelTimeTokenPrices: identifierTokenWindow(windows)} {
				if _, err := SaveOption(key, value, 1); err != nil {
					t.Fatal(err)
				}
			}
			if err := LoadOptionsToSettings(); err != nil {
				t.Fatal(err)
			}
			plan, err := PreviewModelIdentifier(context.Background(), "typo", "gpt-4o")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := CorrectModelIdentifier(context.Background(), "typo", "gpt-4o", plan.Digest, 1, IdentifierPreserveSourcePricing); err != nil {
				t.Fatal(err)
			}
			values := map[string]string{}
			for _, key := range []string{setting.OptionKeyModelPrice, setting.OptionKeyModelPriceExpr, setting.OptionKeyModelTimeTokenPrices} {
				value, _, err := GetOption(key)
				if err != nil {
					t.Fatal(err)
				}
				values[key] = value
			}
			if err := setting.ValidateTokenPriceModes(values); err != nil {
				t.Fatal(err)
			}
			var actual map[string]json.RawMessage
			if err := json.Unmarshal([]byte(values[setting.OptionKeyModelTimeTokenPrices]), &actual); err != nil {
				t.Fatal(err)
			}
			_, hasWindows := actual["gpt-4o"]
			if hasWindows != sourceWindows {
				t.Fatalf("wrong target mode: %s", values[setting.OptionKeyModelTimeTokenPrices])
			}
		})
	}
}

func TestModelIdentifierPriceConflictsRejectStaleAndRollBack(t *testing.T) {
	identifierFixture(t)
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	plan, err := PreviewModelIdentifier(ctx, "typo", "gpt-4o")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := SaveOption(setting.OptionKeyModelRatio, `{"typo":2,"gpt-4o":7}`, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "gpt-4o", plan.Digest, 1, IdentifierPreserveSourcePricing); !errors.Is(err, ErrModelIdentifierConflict) {
		t.Fatalf("stale target price: %v", err)
	}
	plan, err = PreviewModelIdentifier(ctx, "typo", "gpt-4o")
	if err != nil {
		t.Fatal(err)
	}
	before, _ := ReadModelMetadataCatalog(ctx)
	prices := groupConfigurationSnapshot(t)
	if err := DB.Exec(`CREATE TRIGGER reject_price_migration BEFORE INSERT ON model_identifier_changes BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "gpt-4o", plan.Digest, 1, IdentifierPreserveSourcePricing); err == nil {
		t.Fatal("ignored transaction failure")
	}
	after, _ := ReadModelMetadataCatalog(ctx)
	if !reflect.DeepEqual(before, after) || prices != groupConfigurationSnapshot(t) {
		t.Fatal("partial migration escaped rollback")
	}
}

func TestModelIdentifierRetainsLegacyExpressionsWithoutWeakeningWrites(t *testing.T) {
	for _, sourceLegacy := range []bool{false, true} {
		t.Run(fmt.Sprint(sourceLegacy), func(t *testing.T) {
			identifierFixture(t)
			source := "0.01"
			if sourceLegacy {
				source = "true ? 0.01 : old_source_var"
			}
			expressions := map[string]string{"typo": source, "unrelated-bad": "true ? 0.01 : typo_tokens"}
			raw, _ := json.Marshal(expressions)
			if err := DB.Save(&Option{Key: setting.OptionKeyModelPriceExpr, Value: string(raw)}).Error; err != nil {
				t.Fatal(err)
			}
			if err := LoadOptionsToSettings(); err != nil {
				t.Fatal(err)
			}
			ctx := context.Background()
			plan, err := PreviewModelIdentifier(ctx, "typo", "corrected")
			if err != nil {
				t.Fatal(err)
			}
			result, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1)
			if err != nil || !result.Committed || !result.PricingReady {
				t.Fatalf("migration: %+v %v", result, err)
			}
			value, _, err := GetOption(setting.OptionKeyModelPriceExpr)
			if err != nil {
				t.Fatal(err)
			}
			var actual map[string]string
			if err := json.Unmarshal([]byte(value), &actual); err != nil {
				t.Fatal(err)
			}
			delete(expressions, "typo")
			expressions["corrected"] = source
			if !reflect.DeepEqual(expressions, actual) {
				t.Fatalf("rules changed: %+v", actual)
			}
			if _, err := SaveOption(setting.OptionKeyModelPriceExpr, value, 1); err == nil {
				t.Fatal("normal save accepted legacy variables")
			}
			if err := setting.UpdatePricing(setting.OptionKeyModelPriceExpr, value); err == nil {
				t.Fatal("live update accepted legacy variables")
			}
		})
	}
}

func TestModelIdentifierLegacyExpressionChangeInvalidatesReview(t *testing.T) {
	identifierFixture(t)
	raw := `{"typo":"0.01","unrelated-bad":"true ? 0.01 : old_var"}`
	if err := DB.Save(&Option{Key: setting.OptionKeyModelPriceExpr, Value: raw}).Error; err != nil {
		t.Fatal(err)
	}
	plan, err := PreviewModelIdentifier(context.Background(), "typo", "corrected")
	if err != nil {
		t.Fatal(err)
	}
	raw = `{"typo":"0.01","unrelated-bad":"true ? 0.02 : old_var"}`
	if err := DB.Save(&Option{Key: setting.OptionKeyModelPriceExpr, Value: raw}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := CorrectModelIdentifier(context.Background(), "typo", "corrected", plan.Digest, 1); !errors.Is(err, ErrModelIdentifierConflict) {
		t.Fatalf("stale rule accepted: %v", err)
	}
}
