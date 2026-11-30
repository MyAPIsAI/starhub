package relay

import (
	"encoding/json"
	"starhub/common"
	"starhub/model"
	"starhub/pkg/pricingtime"
	"starhub/relay/dto"
	"testing"
)

func TestCacheTTLRatesSettleReserveAndFreeze(t *testing.T) {
	rates, err := pricingtime.NewTokenRates(pricingtime.TokenPrices{InputPerM: "2", OutputPerM: "6", CacheReadPerM: "0.2", CacheWritePerM: "3", AudioInputPerM: "0", AudioOutputPerM: "0", CacheWrite5mPerM: "2.5", CacheWrite1hPerM: "4"})
	if err != nil {
		t.Fatal(err)
	}
	p := &PriceData{ModelName: "ttl", AmountUnit: common.MoneyUnitNano, GroupRatio: 1, OtherRatio: 1, TokenRates: rates}
	var raw dto.ClaudeUsageFields
	if err := json.Unmarshal([]byte(`{"input_tokens":1000000,"output_tokens":1000000,"cache_read_input_tokens":1000000,"cache_creation_input_tokens":3000000,"cache_creation":{"ephemeral_5m_input_tokens":1000000,"ephemeral_1h_input_tokens":1000000}}`), &raw); err != nil {
		t.Fatal(err)
	}
	var acc dto.ClaudeUsageAccumulator
	u, err := acc.Merge(&raw)
	if err != nil {
		t.Fatal(err)
	}
	// Six disjoint classes: 2 + 6 + .2 + 3 + 2.5 + 4 USD.
	if got := ComputeUsageNano(p, u); got != 17_700_000_000 {
		t.Fatalf("settlement %d", got)
	}
	if got := tokenReserveQuota(p, 6_000_000, 1_000_000); got != 30_000_000_000 {
		t.Fatalf("reservation %d", got)
	}
	evidence, err := EncodeTokenBillingEvidence(p, u)
	if err != nil {
		t.Fatal(err)
	}
	entry := &model.Log{Model: "ttl", AmountUnit: common.MoneyUnitNano}
	if err := ApplyBillingEvidence(entry, evidence); err != nil {
		t.Fatal(err)
	}
	if got, err := RecomputeBilledNano(entry); err != nil || got != "17700000000" {
		t.Fatalf("frozen: %s %v", got, err)
	}
	if wire := dto.ClaudeUsageFromIR(u); wire.CacheCreation == nil || *wire.CacheCreation.OneHour != 1_000_000 {
		t.Fatal("TTL lost on serialization")
	}
	// Missing TTL facts use the aggregate rate, without guessing a duration.
	u.PromptTokensDetails.CacheWrite5mTokens, u.PromptTokensDetails.CacheWrite1hTokens = 0, 0
	if got := ComputeUsageNano(p, u); got != 17_200_000_000 {
		t.Fatalf("unknown TTL: %d", got)
	}
}

func TestCacheTTLStreamSnapshotsAndInvalidTotals(t *testing.T) {
	var acc dto.ClaudeUsageAccumulator
	merge := func(raw string) (*dto.Usage, error) {
		var fields dto.ClaudeUsageFields
		if err := json.Unmarshal([]byte(raw), &fields); err != nil {
			return nil, err
		}
		return acc.Merge(&fields)
	}
	first, err := merge(`{"input_tokens":10,"cache_creation_input_tokens":30,"cache_creation":{"ephemeral_5m_input_tokens":10,"ephemeral_1h_input_tokens":20}}`)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := merge(`{"output_tokens":5}`); err != nil {
		t.Fatal(err)
	}
	if _, err := merge(`{"cache_creation":{"ephemeral_1h_input_tokens":31}}`); err == nil {
		t.Fatal("accepted TTL overflow")
	}
	five, hour := acc.Snapshot().CacheWriteTTLTokens()
	if five != 10 || hour != 20 {
		t.Fatal("invalid update mutated accumulator")
	}
	if _, err := merge(`{"cache_creation_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0}}`); err != nil {
		t.Fatal(err)
	}
	five, hour = first.CacheWriteTTLTokens()
	if five != 10 || hour != 20 {
		t.Fatal("snapshot mutated")
	}
	if acc.Snapshot().CacheWriteTokens() != 0 {
		t.Fatal("explicit zero lost")
	}
}
