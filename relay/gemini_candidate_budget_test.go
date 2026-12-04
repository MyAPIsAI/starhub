package relay

import (
	"starhub/relay/dto"
	"testing"
)

func TestGeminiCandidatesIncreaseReservation(t *testing.T) {
	price := &PriceData{ModelRatio: 1, CompletionRatio: 1, GroupRatio: 1, GroupGroupRatio: 1, OtherRatio: 1}
	budget := int64(100)
	req := &dto.GeminiRequest{InputTokens: 10}
	req.GenerationConfig.MaxOutputTokens = &budget
	one := EstimateGeminiPreConsumeQuotaWithPriceData(price, req)
	count := int64(2)
	req.GenerationConfig.CandidateCount = &count
	two := EstimateGeminiPreConsumeQuotaWithPriceData(price, req)
	if two <= one {
		t.Fatalf("multi-candidate output was not reserved: %d <= %d", two, one)
	}
}
