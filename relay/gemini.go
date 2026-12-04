package relay

import (
	"fmt"

	"starhub/common"
	"starhub/relay/dto"
)

func ValidateGeminiRequest(req *dto.GeminiRequest) error {
	if n := req.GenerationConfig.CandidateCount; n != nil && (*n < 1 || *n > common.MaxChatChoices) {
		return fmt.Errorf("candidateCount must be between 1 and %d", common.MaxChatChoices)
	}
	if limit := req.GenerationConfig.MaxOutputTokens; limit != nil && *limit > common.MaxChatMaxTokens {
		return fmt.Errorf("maxOutputTokens must not exceed %d", common.MaxChatMaxTokens)
	}
	return nil
}

func EstimateGeminiPreConsumeQuota(modelName, group, userGroup string, req *dto.GeminiRequest) int64 {
	return EstimateGeminiPreConsumeQuotaWithPriceData(NewPriceDataWithUserGroup(modelName, group, userGroup), req)
}

func EstimateGeminiPreConsumeQuotaWithPriceData(pd *PriceData, req *dto.GeminiRequest) int64 {
	output := int64(common.DefaultCompletionBudgetTokens)
	if req.GenerationConfig.MaxOutputTokens != nil {
		output = *req.GenerationConfig.MaxOutputTokens
	}
	choices := int64(1)
	if req.GenerationConfig.CandidateCount != nil {
		choices = max(1, *req.GenerationConfig.CandidateCount)
	}
	return estimatePreConsume(pd, req.InputTokens+estimateReserveTokens, output*choices)
}
