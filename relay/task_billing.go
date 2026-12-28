package relay

import (
	"encoding/json"
	"fmt"

	"starhub/common"
	"starhub/pkg/pricingtime"
	"starhub/relay/channel"
)

type TaskBillingSnapshot struct {
	Version   int                 `json:"version,omitempty"`
	PriceData PriceData           `json:"price_data"`
	Estimate  channel.TaskPricing `json:"estimate"`
}

func FrozenTaskChannelPolicy(raw string) (*common.ChannelBillingPolicy, error) {
	if raw == "" {
		return nil, nil
	}
	var snapshot struct {
		PriceData PriceData `json:"price_data"`
	}
	if err := json.Unmarshal([]byte(raw), &snapshot); err != nil {
		return nil, err
	}
	return snapshot.PriceData.ChannelBillingPolicy, nil
}

// Version two snapshots carry independent unit prices and complete token facts.
func (s TaskBillingSnapshot) MarshalJSON() ([]byte, error) {
	if s.Version < 0 || s.Version > 5 {
		return nil, fmt.Errorf("unsupported task pricing snapshot version")
	}
	if s.PriceData.HasIndependentTaskPricing() {
		s.Version = 2
	}
	if s.PriceData.AmountUnit == common.MoneyUnitNano {
		s.Version = 3
	} else if s.PriceData.AmountUnit != "" {
		return nil, fmt.Errorf("unsupported task monetary unit")
	}
	if s.PriceData.TaskPolicy != nil {
		s.Version = 4
		if s.PriceData.TaskPolicy.Schema == 2 {
			s.Version = 5
		}
	}
	type snapshot TaskBillingSnapshot
	return json.Marshal(snapshot(s))
}
func (s *TaskBillingSnapshot) UnmarshalJSON(raw []byte) error {
	type snapshot TaskBillingSnapshot
	var value snapshot
	if err := json.Unmarshal(raw, &value); err != nil {
		return err
	}
	if value.Version < 0 || value.Version > 5 || (value.PriceData.TokenRates.Valid() && value.Version < 2) || ((value.Version >= 3) != (value.PriceData.AmountUnit == common.MoneyUnitNano)) || ((value.Version >= 4) != (value.PriceData.TaskPolicy != nil)) || (value.PriceData.AmountUnit != "" && value.PriceData.AmountUnit != common.MoneyUnitNano) {
		return fmt.Errorf("unsupported task pricing snapshot version")
	}
	if value.PriceData.TaskPolicy != nil && ((value.Version == 5) != (value.PriceData.TaskPolicy.Schema == 2)) {
		return fmt.Errorf("video schema does not match its frozen snapshot version")
	}
	if value.Estimate.PromptTokens < 0 || value.Estimate.CompletionTokens < 0 {
		return fmt.Errorf("invalid task token estimate")
	}
	if value.Version < 2 && !value.PriceData.TokenRates.Valid() {
		value.PriceData.TokenTimeAdjustment = pricingtime.TokenAdjustment{}
	}
	*s = TaskBillingSnapshot(value)
	return nil
}

// TaskPricingQuota converts a platform's TaskPricing into quota (the
// billing half of the P3.3 lifecycle: platforms report prices, the relay
// owns the quota math).
//
//	per-call platforms:  PerCallUSD x Units x group_ratio
//	token platforms:     token billing on Prompt/CompletionTokens
func TaskPricingQuota(modelName, group string, p channel.TaskPricing) int64 {
	return TaskPricingQuotaWithUserGroup(modelName, group, "", p)
}

// TaskPricingQuotaWithUserGroup is TaskPricingQuota with the user's own
// group for the group x group matrix multiplier.
func TaskPricingQuotaWithUserGroup(modelName, group, userGroup string, p channel.TaskPricing) int64 {
	return TaskPricingQuotaWithPriceData(NewPriceDataWithUserGroup(modelName, group, userGroup), p)
}

// TaskPricingQuotaWithPriceData uses the pricing snapshot captured at submit.
//
//	expression (ExprVars non-empty) -> Eval(expr, ExprVars) USD
//	per-call (PerCallUSD > 0)       -> PerCallUSD x Units x EffectiveRatio
//	token                           -> token billing on Prompt/CompletionTokens
//
// A version two token contract takes priority and uses base token rates
// outside independent windows. Other contracts retain legacy precedence.
// Configured expressions require their complete variable contract. Missing
// facts and evaluation errors return InvalidPricingQuota without repricing.
func TaskPricingQuotaWithPriceData(pd *PriceData, p channel.TaskPricing) int64 {
	if pd.TaskPolicy != nil {
		var value int64
		var err error
		if p.ContractStatus == "" {
			if p.ContractFacts != nil {
				value, err = VideoReservationForFacts(pd, p.ContractFacts)
			} else {
				value, err = VideoReservation(pd)
			}
		} else {
			value, _, err = VideoPolicyCharge(pd, p.ContractFacts, p.ContractStatus, "")
		}
		if err != nil {
			return InvalidPricingQuota
		}
		return value
	}
	if pd.HasIndependentTaskPricing() {
		if p.Usage != nil {
			return tokenUsageQuota(pd, p.Usage)
		}
		return taskTokenReserveQuota(pd, p.PromptTokens, p.CompletionTokens)
	}
	if pd.IsExpression() {
		q, _ := evalExpression(pd, p.ExprVars)
		return q
	}
	if p.PerCallUSD > 0 && p.Units > 0 {
		if pd.AmountUnit == common.MoneyUnitNano {
			copy := *pd
			copy.AddOtherRatio(p.Units)
			return priceUSDNano(&copy, p.PerCallUSD)
		}
		return common.QuotaFromFloat64(
			p.PerCallUSD * p.Units * float64(common.QuotaPerUSD) * pd.EffectiveRatio())
	}
	if p.PerCallUSD > 0 && p.Units <= 0 {
		return 0 // zero units on a priced platform = full refund / free
	}
	return tokenUsageQuota(pd, &Usage{
		PromptTokens:     p.PromptTokens,
		CompletionTokens: p.CompletionTokens,
	})
}
