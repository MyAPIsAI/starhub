package relay

import (
	"starhub/common"
	"starhub/model"
	"starhub/pkg/pricingtime"
	"starhub/setting"
	"testing"
)

func TestBillingDisplayUsesFrozenPricesAndPreservesHistoricalUnknowns(t *testing.T) {
	p := &PriceData{ModelName: "frozen-display", PriceVersion: 12, AmountUnit: common.MoneyUnitNano, ModelRatio: 2, CompletionRatio: 4, GroupRatio: 0.5, OtherRatio: 1, UsingGroup: "custom", UserGroup: "default", GroupGroupRatio: 2}
	raw, err := EncodeTokenBillingEvidence(p, &Usage{PromptTokens: 7, CompletionTokens: 3})
	if err != nil {
		t.Fatal(err)
	}
	entry := &model.Log{Model: p.ModelName, AmountUnit: p.AmountUnit, PriceVersion: p.PriceVersion, BillingEvidence: raw, QuotaRemainderNano: 1, UnfundedQuotaRemainderNano: 2, PromptTokens: 7, CompletionTokens: 3}
	before := DescribeBilling(entry)
	if !before.Available || before.Rates["input"] != "2" || before.Rates["output"] != "8" || before.Group != "custom" || before.Multipliers["effective"] != "1" || before.ChargedNano != "1" || before.UnfundedNano != "2" {
		t.Fatalf("display: %+v", before)
	}
	setting.ResetAllToDefaults()
	defer setting.ResetAllToDefaults()
	if err := setting.UpdateOption(setting.OptionKeyModelRatio, `{"frozen-display":99}`); err != nil {
		t.Fatal(err)
	}
	after := DescribeBilling(entry)
	if after.Rates["input"] != before.Rates["input"] || after.PriceVersion != "12" {
		t.Fatal("live price contaminated historical evidence")
	}
	entry.PriceVersion++
	if DescribeBilling(entry).Available {
		t.Fatal("mismatched evidence displayed as valid")
	}
	if legacy := DescribeBilling(&model.Log{Model: "frozen-display"}); legacy.Available || legacy.Rates != nil || legacy.Group != "" {
		t.Fatal("historical values invented")
	}
}

func TestBillingDisplayRetainsAllIndependentRatesAndExplicitFreePrices(t *testing.T) {
	rates, err := pricingtime.NewTokenRates(pricingtime.TokenPrices{InputPerM: "0", OutputPerM: "0", CacheReadPerM: "0", CacheWritePerM: "0", CacheWrite5mPerM: "2.5", CacheWrite1hPerM: "4", AudioInputPerM: "0", AudioOutputPerM: "0"})
	if err != nil {
		t.Fatal(err)
	}
	p := &PriceData{ModelName: "cache-display", AmountUnit: common.MoneyUnitNano, GroupRatio: 1, OtherRatio: 1, TokenRates: rates}
	raw, err := EncodeTokenBillingEvidence(p, &Usage{})
	if err != nil {
		t.Fatal(err)
	}
	d := DescribeBilling(&model.Log{Model: p.ModelName, AmountUnit: p.AmountUnit, BillingEvidence: raw})
	if !d.Available || len(d.Rates) != 8 || d.Rates["5m"] != "2.5" || d.Rates["1h"] != "4" || d.Rates["input"] != "0" {
		t.Fatalf("independent display: %+v", d)
	}
}
