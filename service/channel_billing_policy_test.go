package service

import (
	"encoding/json"
	"starhub/common"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/channel/openai"
	"starhub/relay/dto"
	"testing"
)

func TestTaskChannelPolicyUsesSubmissionSnapshot(t *testing.T) {
	for _, tc := range []struct {
		name, status, code string
		policy             common.ChannelBillingPolicy
		outputs            []string
		exempt             bool
	}{
		{"empty", "succeeded", "", common.ChannelBillingPolicy{EmptyResponse: true}, nil, true},
		{"delivered", "succeeded", "", common.ChannelBillingPolicy{EmptyResponse: true}, []string{"https://fixture.invalid/video.mp4"}, false},
		{"cancelled", "cancelled", "", common.ChannelBillingPolicy{Interrupted: true}, nil, true},
		{"filtered", "failed", "content_policy_violation", common.ChannelBillingPolicy{ContentFiltered: true}, nil, true},
		{"ordinary failure", "failed", "provider_error", common.ChannelBillingPolicy{ContentFiltered: true}, nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			policy := tc.policy
			pd := relay.PriceData{ModelName: "sora-2", GroupRatio: 1, OtherRatio: 1, ModelPriceUSD: 0.01, ChannelBillingPolicy: &policy}
			raw, err := json.Marshal(relay.TaskBillingSnapshot{PriceData: pd, Estimate: channel.TaskPricing{PerCallUSD: 0.01, Units: 1}})
			if err != nil {
				t.Fatal(err)
			}
			policy = common.ChannelBillingPolicy{}
			task := &model.Task{Model: "sora-2", Group: "default", RequestMeta: `{"model":"sora-2","prompt":"fixture","seconds":4,"n":1}`, PricingMeta: string(raw)}
			result := &dto.TaskResult{Status: tc.status, FailureCode: tc.code, Outputs: tc.outputs}
			actual, err := taskFinalQuota(task, openai.VideoTaskAdaptor{}, result)
			if err != nil {
				t.Fatal(err)
			}
			var evidence relay.BillingEvidence
			if err := json.Unmarshal([]byte(result.BillingEvidence), &evidence); err != nil {
				t.Fatal(err)
			}
			if tc.exempt && (actual != 0 || evidence.ExemptionReason == "") || !tc.exempt && evidence.ExemptionReason != "" {
				t.Fatalf("task policy changed after submission: actual=%d evidence=%s", actual, result.BillingEvidence)
			}
			if tc.name == "delivered" && actual <= 0 {
				t.Fatal("delivered video was waived")
			}
			frozen, err := relay.FrozenTaskChannelPolicy(task.PricingMeta)
			if err != nil || frozen == nil || *frozen != tc.policy {
				t.Fatal("snapshot policy not retained", frozen, err)
			}
		})
	}
}
