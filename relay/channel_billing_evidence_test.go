package relay

import (
	"encoding/json"
	"testing"

	"starhub/common"
	"starhub/model"
)

func TestChannelBillingExemptionEvidenceRejectsAlteredRecords(t *testing.T) {
	policy := common.ChannelBillingPolicy{EmptyResponse: true}
	facts := common.ResponseBillingFacts{Observed: true, Complete: true}
	price := &PriceData{ModelName: "exempt-evidence", AmountUnit: common.MoneyUnitNano, PriceVersion: 71, ChannelBillingPolicy: &policy}
	base := &model.Log{Model: price.ModelName, AmountUnit: price.AmountUnit, PriceVersion: price.PriceVersion, PromptTokens: 10}
	if err := attachTokenBillingEvidence(base, price, &Usage{PromptTokens: 10, ResponseFacts: &facts}); err != nil {
		t.Fatal(err)
	}
	if replay, err := RecomputeBilledNano(base); err != nil || replay != "0" {
		t.Fatalf("valid exemption: %s %v", replay, err)
	}
	for _, mode := range []string{"policy", "facts", "reason", "log-reason", "charge", "remainder", "unfunded", "kind"} {
		t.Run(mode, func(t *testing.T) {
			entry := *base
			var evidence BillingEvidence
			if err := json.Unmarshal([]byte(entry.BillingEvidence), &evidence); err != nil {
				t.Fatal(err)
			}
			switch mode {
			case "policy":
				evidence.Price.ChannelBillingPolicy.EmptyResponse = false
			case "facts":
				evidence.ResponseFacts.HasOutput = true
			case "reason":
				evidence.ExemptionReason = "interrupted"
			case "log-reason":
				entry.BillingExemption = ""
			case "charge":
				entry.Quota = 1
			case "remainder":
				entry.QuotaRemainderNano = 1
			case "unfunded":
				entry.UnfundedQuotaRemainderNano = 1
			case "kind":
				evidence.Kind = "unknown"
			}
			raw, err := json.Marshal(evidence)
			if err != nil {
				t.Fatal(err)
			}
			entry.BillingEvidence = string(raw)
			if amount, err := RecomputeBilledNano(&entry); err == nil || amount != "" {
				t.Fatalf("altered exemption accepted: %s %v", amount, err)
			}
		})
	}
}
