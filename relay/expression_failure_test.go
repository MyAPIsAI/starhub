package relay

import (
	"starhub/common"
	"strings"
	"testing"
)

func TestExpressionFailureNeverSelectsAnotherTariff(t *testing.T) {
	for _, expression := range []string{"1 / 0", "-0.01", strings.Repeat("9", 200) + " * " + strings.Repeat("9", 200), "prompt_tokens < 1000 ? 0.01 : typo_tokens"} {
		for _, unit := range []string{"", common.MoneyUnitNano} {
			p := &PriceData{PriceExpr: expression, ModelRatio: 2, CompletionRatio: 1, ModelPriceUSD: 0.04, GroupRatio: 1, OtherRatio: 1, AmountUnit: unit}
			usage := &Usage{PromptTokens: 100}
			if ComputeUsageQuota(p, usage) != InvalidPricingQuota || ComputeUsageNano(p, usage) != InvalidPricingQuota || ExactFeeMicroUSD(p, usage) != InvalidPricingQuota || estimatePreConsume(p, 100, 100) != InvalidPricingQuota {
				t.Fatalf("invalid expression switched prices: %q %q", expression, unit)
			}
		}
	}
	p := &PriceData{PriceExpr: "0", ModelPriceUSD: 0.04, GroupRatio: 1, OtherRatio: 1}
	if ComputeUsageQuota(p, &Usage{PromptTokens: 100}) != 0 {
		t.Fatal("explicit free expression must remain valid")
	}
}
