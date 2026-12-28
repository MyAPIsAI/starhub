package service

import (
	"encoding/json"
	"errors"
	"slices"
	"time"

	"starhub/model"
	"starhub/pkg/taskpricing"
	"starhub/relay"
	"starhub/relay/dto"
)

func settleVideoContract(task *model.Task, result *dto.TaskResult, forcedRefund string) (*model.Task, error) {
	pd, err := relay.VideoTaskPrice(task)
	if err != nil {
		return task, err
	}
	var request dto.TaskRequest
	if err := json.Unmarshal([]byte(task.RequestMeta), &request); err != nil {
		return task, err
	}
	if dto.IsTerminalTaskStatus(task.Status) {
		var previous dto.TaskResult
		if json.Unmarshal([]byte(task.ResultMeta), &previous) != nil {
			return task, errors.New("stored video outcome is unavailable")
		}
		result.Status = previous.Status
		result.Outputs = previous.Outputs
		result.FailReason = previous.FailReason
		result.FailureCode = previous.FailureCode
		combined := mapCopyVideoFacts(previous.BillingFacts)
		for name, value := range result.BillingFacts {
			combined[name] = value
		}
		result.BillingFacts = combined
	}
	if task.UsageDeadline > 0 && time.Now().Unix() >= task.UsageDeadline {
		forcedRefund = "video_usage_timeout"
	}
	facts, factErr := relay.VideoResultFacts(pd, &request, result)
	responseFacts := dto.TaskResponseBillingFacts(result)
	exemption := ""
	if pd.ChannelBillingPolicy != nil {
		exemption = pd.ChannelBillingPolicy.Exemption(responseFacts)
	}
	if exemption != "" {
		forcedRefund = "channel_policy_" + exemption
	}
	required, err := pd.TaskPolicy.RequiredFactsFor(facts)
	if err != nil && forcedRefund == "" {
		return task, err
	}
	needsTokens := slices.Contains(required, "prompt_tokens") || slices.Contains(required, "completion_tokens") || slices.Contains(required, "total_tokens")
	if result.BillingFactError != "" && needsTokens {
		factErr = taskpricing.ErrInvalidUsage
	}
	policy := pd.TaskPolicy
	refund := forcedRefund != "" || (result.Status == "failed" && policy.OnFailure == "refund") || (result.Status == "cancelled" && policy.OnCancel == "refund")
	if refund {
		factErr = nil
	}
	var actual int64
	var evidence *relay.VideoPolicyEvidence
	if factErr == nil {
		actual, evidence, err = relay.VideoPolicyCharge(pd, facts, result.Status, forcedRefund)
	} else {
		err = factErr
	}
	if err != nil {
		if errors.Is(err, taskpricing.ErrMissingUsage) || errors.Is(err, taskpricing.ErrInvalidUsage) {
			code := "video_usage_missing"
			if errors.Is(err, taskpricing.ErrInvalidUsage) {
				code = "invalid_video_usage"
			}
			result.BillingFacts = facts
			metadata, _ := json.Marshal(result)
			stored, saveErr := model.WaitVideoUsage(task.ID, result.Status, result.FailReason, string(metadata), policy.UsageWaitSeconds, code, task.ResultMeta)
			if saveErr == nil {
				*task = *stored
			}
			return task, saveErr
		}
		forcedRefund = "pricing_expression_failed"
		refund = true
		actual, evidence, err = relay.VideoPolicyCharge(pd, facts, result.Status, forcedRefund)
		if err != nil {
			return task, err
		}
	}
	result.BillingFacts = facts
	result.BillingUsageSource = "contract_facts"
	result.BillingEvidence, err = relay.EncodeVideoBillingEvidence(pd, evidence)
	if err != nil {
		return task, err
	}
	if pd.ChannelBillingPolicy != nil {
		result.BillingEvidence, _, err = relay.WithChannelBillingFacts(result.BillingEvidence, *pd.ChannelBillingPolicy, responseFacts)
		if err != nil {
			return task, err
		}
	}
	metadata, err := json.Marshal(result)
	if err != nil {
		return task, err
	}
	stored, err := model.PrepareVideoSettlement(task.ID, result.Status, result.FailReason, string(metadata), actual, refund, forcedRefund)
	if err != nil {
		return task, err
	}
	*task = *stored
	if task.PendingStatus == "" {
		return task, nil
	}
	return settlePendingTask(task)
}

func mapCopyVideoFacts(facts map[string]string) map[string]string {
	copy := make(map[string]string, len(facts))
	for name, value := range facts {
		copy[name] = value
	}
	return copy
}

func refundExpiredVideo(task *model.Task) (*model.Task, error) {
	var result dto.TaskResult
	if json.Unmarshal([]byte(task.ResultMeta), &result) != nil {
		return task, errors.New("stored video result is unavailable")
	}
	return settleVideoContract(task, &result, "video_usage_timeout")
}
