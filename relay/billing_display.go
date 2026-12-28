package relay

import (
	"encoding/json"
	"math/big"
	"starhub/common"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"strconv"
)

type BillingDisplay struct {
	ExemptionReason string               `json:"exemption_reason,omitempty"`
	Video           *VideoPolicyEvidence `json:"video,omitempty"`
	Error           string               `json:"error,omitempty"`
	Schema          string               `json:"schema"`
	Available       bool                 `json:"available"`
	Kind            string               `json:"kind,omitempty"`
	Mode            string               `json:"mode,omitempty"`
	Group           string               `json:"group,omitempty"`
	PriceVersion    string               `json:"price_version,omitempty"`
	Unit            string               `json:"unit,omitempty"`
	Rates           map[string]string    `json:"rates,omitempty"`
	Multipliers     map[string]string    `json:"multipliers,omitempty"`
	Expression      string               `json:"expression,omitempty"`
	Window          string               `json:"window,omitempty"`
	Timezone        string               `json:"timezone,omitempty"`
	Usage           *dto.Usage           `json:"usage,omitempty"`
	Native          *channel.TaskPricing `json:"native,omitempty"`
	Plugin          *PluginBillingFacts  `json:"plugin,omitempty"`
	ChargedNano     string               `json:"charged_nano"`
	UnfundedNano    string               `json:"unfunded_nano"`
	ReservationID   string               `json:"reservation_id,omitempty"`
}

func frozenDecimal(value *big.Rat) string {
	d := new(big.Int).Set(value.Denom())
	counts := [2]int{}
	for i, factor := range []int64{2, 5} {
		for new(big.Int).Mod(d, big.NewInt(factor)).Sign() == 0 {
			d.Quo(d, big.NewInt(factor))
			counts[i]++
		}
	}
	if d.Cmp(big.NewInt(1)) != 0 {
		return value.RatString()
	}
	return value.FloatString(max(counts[0], counts[1]))
}

// DescribeBilling reads only the immutable settlement evidence, never live settings.
func DescribeBilling(entry *model.Log) BillingDisplay {
	result := BillingDisplay{Schema: "billing_details_v1", ChargedNano: common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano).String(), UnfundedNano: common.QuotaMoney(entry.UnfundedQuota, entry.UnfundedQuotaRemainderNano).String(), ReservationID: entry.QuotaReservationID}
	var evidence BillingEvidence
	if len(entry.BillingEvidence) > 1<<20 || json.Unmarshal([]byte(entry.BillingEvidence), &evidence) != nil || evidence.Version != 1 || evidence.Price.ModelName != entry.Model || evidence.Price.PriceVersion != entry.PriceVersion || evidence.Price.AmountUnit != entry.AmountUnit {
		return result
	}
	if evidence.Usage != nil && (evidence.Usage.PromptTokens != entry.PromptTokens || evidence.Usage.CompletionTokens != entry.CompletionTokens) {
		return result
	}
	switch evidence.Kind {
	case "tokens", "image_tokens", "image_per_call", "image_expression", "native", "plugin", "video_policy":
	default:
		return result
	}
	p := evidence.Price
	if validateChannelExemption(evidence) != nil || evidence.ExemptionReason != entry.BillingExemption {
		return result
	}
	result.ExemptionReason = evidence.ExemptionReason
	result.Error = evidence.Error
	result.Available = true
	result.Kind = evidence.Kind
	result.Group = p.UsingGroup
	result.PriceVersion = strconv.FormatInt(p.PriceVersion, 10)
	result.Mode = "tokens"
	result.Unit = "USD/1M tokens"
	result.Usage = evidence.Usage
	result.Native = evidence.Native
	result.Plugin = evidence.Plugin
	result.Multipliers = map[string]string{"group": frozenDecimal(decimalRatio(p.GroupRatio, "group")), "other": frozenDecimal(decimalRatio(p.OtherRatio, "other")), "effective": frozenDecimal(nanoEffectiveRatio(&p))}
	if p.OtherRatioExact != "" {
		result.Multipliers["other"] = p.OtherRatioExact
	}
	if p.UserGroup != "" && p.UsingGroup != "" {
		result.Multipliers["account"] = frozenDecimal(decimalRatio(p.GroupGroupRatio, "group_group"))
	}
	timeRatio := p.TimeAdjustment.Multiplier
	if timeRatio == 0 {
		timeRatio = 1
	}
	result.Multipliers["time"] = frozenDecimal(decimalRatio(timeRatio, "time"))
	result.Window = p.TimeAdjustment.WindowID
	result.Timezone = p.TimeAdjustment.Timezone
	if p.TokenTimeAdjustment.WindowID != "" {
		result.Window = p.TokenTimeAdjustment.WindowID
		result.Timezone = p.TokenTimeAdjustment.Timezone
	}
	switch {
	case p.TaskPolicy != nil:
		result.Video = evidence.Video
		result.Mode = "tokens"
		result.Rates = map[string]string{}
		if p.TaskPolicy.InputPerM != nil {
			result.Rates["input"] = *p.TaskPolicy.InputPerM
		}
		if p.TaskPolicy.OutputPerM != nil {
			result.Rates["output"] = *p.TaskPolicy.OutputPerM
		}
		if p.TaskPolicy.Mode == "per_request" {
			result.Mode = "per_call"
			result.Unit = "USD/task"
			result.Rates["per_call"] = p.TaskPolicy.PerRequestUSD
		}
		if p.TaskPolicy.Mode == "expression" {
			result.Mode = "expression"
			result.Unit = "USD"
			result.Expression = p.TaskPolicy.Expression
		}
	case p.IsExpression():
		result.Mode = "expression"
		result.Unit = "USD"
		result.Expression = p.PriceExpr
	case p.IsPerCall():
		result.Mode = "per_call"
		result.Unit = "USD/call"
		result.Rates = map[string]string{"per_call": strconv.FormatFloat(p.ModelPriceUSD, 'g', -1, 64)}
	case evidence.Native != nil && evidence.Native.PerCallUSD > 0:
		result.Mode = "native_units"
		result.Unit = "USD/unit"
		result.Rates = map[string]string{"per_call": strconv.FormatFloat(evidence.Native.PerCallUSD, 'g', -1, 64)}
	case p.TokenRates.Valid():
		r := p.TokenRates.Prices()
		result.Rates = map[string]string{"input": r.InputPerM, "output": r.OutputPerM, "read": r.CacheReadPerM, "write": r.CacheWritePerM, "5m": r.CacheWrite5mPerM, "1h": r.CacheWrite1hPerM, "audio_in": r.AudioInputPerM, "audio_out": r.AudioOutputPerM}
	case evidence.Kind == "plugin":
		result.Mode = "plugin"
		result.Unit = "USD"
	default:
		input := decimalRatio(p.ModelRatio, "model")
		result.Rates = map[string]string{"input": frozenDecimal(input), "output": frozenDecimal(new(big.Rat).Mul(input, decimalRatio(p.CompletionRatio, "completion"))), "read": frozenDecimal(new(big.Rat).Mul(input, decimalRatio(p.CacheRatio, "cache")))}
	}
	return result
}
