package relay

import (
	"errors"
	"log"
	"math"
	"math/big"
	"time"

	"starhub/common"
	"starhub/pkg/billingexpr"
	"starhub/pkg/pricingtime"
	"starhub/pkg/taskpricing"
	"starhub/setting"
)

// PriceData carries every multiplier of one request's bill:
//
//	base price   = per-token ratio billing, per-call fixed price, or a
//	               billing expression (highest priority)
//	final quota  = base x group_ratio x time_ratio x other_ratio
//
// other_ratio accumulates the special multipliers (audio token share, image
// resolution, video seconds, ...) via AddOtherRatio — the image / video
// relays (P3) plug in here without touching the settlement core.
type PriceData struct {
	ChannelBillingPolicy   *common.ChannelBillingPolicy `json:"channel_billing_policy,omitempty"`
	TaskPolicy             *taskpricing.Policy          `json:"task_policy,omitempty"`
	PriceVersion           int64                        `json:"price_version"`
	AmountUnit             string                       `json:"amount_unit,omitempty"`
	OtherRatioExact        string                       `json:"other_ratio_exact,omitempty"`
	QuotaReservationID     string                       `json:"-"`
	ModelName              string
	ModelRatio             float64
	CompletionRatio        float64
	missingModelRatio      bool
	missingCompletionRatio bool
	// ModelPriceUSD > 0 switches the model to per-call billing.
	ModelPriceUSD  float64
	HasModelPrice  bool
	TimeAdjustment pricingtime.Adjustment
	PricingTime    time.Time
	// TokenRates is populated only by validated independent token tariffs.
	TokenRates          pricingtime.TokenRates
	TokenTimeAdjustment pricingtime.TokenAdjustment
	// PriceExpr, when configured, wins over per-call and token billing.
	PriceExpr string

	GroupRatio      float64
	GroupGroupRatio float64
	CacheRatio      float64
	AudioRatio      float64
	OtherRatio      float64
	// UserGroup is the user's own group (for the group x group matrix).
	// Empty means no extra matrix multiplier.
	UserGroup string
	// UsingGroup is the group the request is billed through (the token /
	// channel group). Empty means no extra matrix multiplier.
	UsingGroup string
}

func (p *PriceData) HasExplicitPricing() bool {
	return p.TaskPolicy != nil || p.PriceExpr != "" || p.ModelPriceUSD > 0 || p.TokenRates.Valid() || !p.missingModelRatio
}

// NewPriceData resolves all billing inputs for a model / group from the
// current settings. The user group (for the group x group matrix) defaults
// to empty; use NewPriceDataWithUserGroup when the matrix should apply.
func NewPriceData(modelName, group string) *PriceData {
	return newPriceData(modelName, group, "")
}

func newPriceData(modelName, group, userGroup string) *PriceData {
	inputs := setting.ResolvePricing(modelName, group, userGroup)
	return priceDataFromInputs(modelName, group, userGroup, inputs)
}

// CapturePricing returns value snapshots for a request's eligible groups.
// Callers copy a value before applying per-attempt special multipliers.
func CapturePricing(modelName string, groups []string, userGroup string) map[string]PriceData {
	inputs := setting.ResolvePricingGroups(modelName, groups, userGroup)
	return capturedPriceData(modelName, userGroup, inputs)
}

func CapturePricingAt(modelName string, groups []string, userGroup string, at time.Time) map[string]PriceData {
	return capturedPriceData(modelName, userGroup, setting.ResolvePricingGroupsAt(modelName, groups, userGroup, at))
}

func NewPriceDataAt(modelName, group, userGroup string, at time.Time) *PriceData {
	return priceDataFromInputs(modelName, group, userGroup, setting.ResolvePricingAt(modelName, group, userGroup, at))
}

func capturedPriceData(modelName, userGroup string, inputs map[string]setting.PricingInputs) map[string]PriceData {
	result := make(map[string]PriceData, len(inputs))
	for group, value := range inputs {
		result[group] = *priceDataFromInputs(modelName, group, userGroup, value)
	}
	return result
}

func priceDataFromInputs(modelName, group, userGroup string, inputs setting.PricingInputs) *PriceData {
	pd := &PriceData{
		TaskPolicy:             inputs.TaskPolicy,
		PriceVersion:           inputs.Version,
		ModelName:              modelName,
		ModelRatio:             inputs.ModelRatio,
		CompletionRatio:        inputs.CompletionRatio,
		missingModelRatio:      !inputs.HasModelRatio,
		missingCompletionRatio: !inputs.HasCompletion,
		GroupRatio:             inputs.GroupRatio,
		GroupGroupRatio:        inputs.GroupGroupRatio,
		CacheRatio:             inputs.CacheRatio,
		AudioRatio:             inputs.AudioRatio,
		OtherRatio:             1,
		HasModelPrice:          inputs.HasModelPrice,
		TimeAdjustment:         inputs.TimeAdjustment,
		TokenRates:             inputs.TokenRates,
		TokenTimeAdjustment:    inputs.TokenAdjustment,
		PricingTime:            inputs.PricingAt,
		UsingGroup:             group,
		UserGroup:              userGroup,
	}
	if inputs.ModelPriceUSD > 0 {
		pd.ModelPriceUSD = inputs.ModelPriceUSD
	}
	if inputs.PriceExpr != "" {
		pd.PriceExpr = inputs.PriceExpr
	}
	return pd
}

// NewPriceDataWithUserGroup is NewPriceData plus the user's own group, so the
// group x group matrix multiplier can apply. The matrix entry for
// (userGroup, usingGroup) multiplies the effective ratio; a missing entry is
// 1.0 (no extra multiplier).
func NewPriceDataWithUserGroup(modelName, group, userGroup string) *PriceData {
	return newPriceData(modelName, group, userGroup)
}

// AddOtherRatio multiplies a special billing multiplier (audio / image
// resolution / video seconds ...) into the chain. The product is clamped at
// common.MaxRatioProduct — a clamped value is audited with the
// quota_saturation marker instead of overflowing downstream.
func (p *PriceData) AddOtherRatio(ratio float64) {
	exact := decimalRatio(p.OtherRatio, "other")
	if p.OtherRatioExact != "" {
		if prior, ok := new(big.Rat).SetString(p.OtherRatioExact); ok {
			exact = prior
		}
	}
	exact.Mul(exact, decimalRatio(ratio, "other"))
	if exact.Cmp(new(big.Rat).SetInt64(int64(common.MaxRatioProduct))) > 0 {
		exact.SetInt64(int64(common.MaxRatioProduct))
	}
	p.OtherRatioExact = exact.RatString()
	p.OtherRatio = common.ClampRatio(p.OtherRatio*ratio, "other")
}

// EffectiveRatio is the full multiplier applied on top of the base price.
// The group x group matrix multiplier applies when both UserGroup and
// UsingGroup are set; a missing matrix entry is 1.0 (no extra multiplier).
func (p *PriceData) EffectiveRatio() float64 {
	r := p.GroupRatio * p.OtherRatio
	// Old persisted snapshots have no time adjustment; positive-only schedule
	// validation makes zero an unambiguous legacy default of one.
	if p.TimeAdjustment.Multiplier != 0 {
		r *= p.TimeAdjustment.Multiplier
	}
	if p.UserGroup != "" && p.UsingGroup != "" {
		r *= p.GroupGroupRatio
	}
	return common.ClampRatio(r, "effective")
}

// IsExpression reports whether the model is billed by pricing expression.
func (p *PriceData) IsExpression() bool { return p.PriceExpr != "" }

// IsPerCall reports whether the model is billed per call (fixed price).
func (p *PriceData) IsPerCall() bool { return p.ModelPriceUSD > 0 }

var ErrPricingExpression = errors.New("billing expression could not produce a valid price")

// InvalidPricingQuota is an error sentinel, never a charge or a free tariff.
// Reservation and settlement boundaries must reject it before moving funds.
const InvalidPricingQuota int64 = -1

func expressionUSD(p *PriceData, vars map[string]float64) (float64, error) {
	usd, err := billingexpr.Eval(p.PriceExpr, vars)
	if err != nil || usd < 0 || math.IsNaN(usd) || math.IsInf(usd, 0) {
		return 0, ErrPricingExpression
	}
	return usd, nil
}

// evalExpression never substitutes another tariff for a configured expression.
func evalExpression(p *PriceData, vars map[string]float64) (int64, bool) {
	usd, err := expressionUSD(p, vars)
	if err != nil {
		return InvalidPricingQuota, false
	}
	return priceUSDToQuota(p, usd), true
}

// ComputeUsageQuota prices one usage report:
//
//	expression     -> Eval(expr, usage vars) USD
//	per-call price -> ModelPriceUSD
//	otherwise      -> token billing with cache / audio detail
//
// Every float -> int conversion goes through common.QuotaFromFloat64
// (saturating, audited). An invalid expression returns InvalidPricingQuota.
func ComputeUsageQuota(p *PriceData, usage *Usage) int64 {
	if p.TaskPolicy != nil {
		return InvalidPricingQuota
	}
	if p.AmountUnit == common.MoneyUnitNano {
		return ComputeUsageNano(p, usage)
	}
	if usage == nil {
		usage = &Usage{}
	}
	if p.IsExpression() {
		vars := map[string]float64{
			"prompt_tokens":     float64(usage.PromptTokens),
			"completion_tokens": float64(usage.CompletionTokens),
			"total_tokens":      float64(usage.PromptTokens + usage.CompletionTokens),
		}
		q, _ := evalExpression(p, vars)
		return q
	}
	if p.IsPerCall() {
		return priceUSDToQuota(p, p.ModelPriceUSD)
	}
	return tokenUsageQuota(p, usage)
}

// priceUSDToQuota converts a per-call / expression USD price into quota.
// A configured positive price always bills at least 1 quota so rounding can
// never silently wash out a paid model.
func priceUSDToQuota(p *PriceData, usd float64) int64 {
	if p.AmountUnit == common.MoneyUnitNano {
		return priceUSDNano(p, usd)
	}
	if usd <= 0 {
		return 0
	}
	quota := common.QuotaFromFloat64(usd * float64(common.QuotaPerUSD) * p.EffectiveRatio())
	if quota == 0 {
		quota = 1
	}
	return quota
}

// tokenUsageQuota implements the per-token formula:
//
//	effective input  = text + cached x cache_ratio + audio x audio_ratio
//	effective output = text x completion_ratio + audio x audio_ratio
//	quota            = (in + out) x model_ratio / 1e6 x QuotaPerUSD x ratios
//
// Cached / audio tokens are subsets of the usage totals, so a lying upstream
// cannot inflate the discount beyond the totals (clamped in Usage helpers).
func tokenUsageQuota(p *PriceData, usage *Usage) int64 {
	if p.AmountUnit == common.MoneyUnitNano {
		return tokenUsageNano(p, usage)
	}
	if p.TokenRates.Valid() {
		return independentUsageQuota(p, usage)
	}
	if p.missingModelRatio {
		log.Printf("[billing_ratio_fallback] model=%q option=%s fallback=%g", p.ModelName, setting.OptionKeyModelRatio, p.ModelRatio)
	}
	if p.missingCompletionRatio {
		log.Printf("[billing_ratio_fallback] model=%q option=%s fallback=%g", p.ModelName, setting.OptionKeyCompletionRatio, p.CompletionRatio)
	}
	promptTokens := max64(usage.PromptTokens, 0)
	completionTokens := max64(usage.CompletionTokens, 0)

	cached := usage.CachedTokens()
	inputAudio := usage.InputAudioTokens()
	// Cache writes are included once at the normal platform input rate.
	textInput := promptTokens - cached - inputAudio
	if textInput < 0 {
		textInput = 0
	}

	outputAudio := usage.OutputAudioTokens()
	textOutput := completionTokens - outputAudio
	if textOutput < 0 {
		textOutput = 0
	}

	effectiveInput := float64(textInput) +
		float64(cached)*p.CacheRatio +
		float64(inputAudio)*p.AudioRatio
	effectiveOutput := float64(textOutput)*p.CompletionRatio +
		float64(outputAudio)*p.AudioRatio

	cost := (effectiveInput + effectiveOutput) * p.ModelRatio / 1e6 *
		float64(common.QuotaPerUSD) * p.EffectiveRatio()
	quota := common.QuotaFromFloat64(cost)
	if quota == 0 && promptTokens+completionTokens > 0 {
		// Any real token usage bills at least 1 quota.
		quota = 1
	}
	return quota
}

func max64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

// ExactFeeMicroUSD returns the precise fee in micro-USD (1 USD = 1,000,000)
// before rounding to integer quota. This mirrors ComputeUsageQuota but
// preserves the pre-rounding value so logs support offline recomputation.
func ExactFeeMicroUSD(p *PriceData, usage *Usage) int64 {
	if p.AmountUnit == common.MoneyUnitNano {
		quota := ComputeUsageNano(p, usage)
		if quota < 0 {
			return InvalidPricingQuota
		}
		return quota / 1000
	}
	if usage == nil {
		usage = &Usage{}
	}
	if p.IsExpression() {
		vars := map[string]float64{
			"prompt_tokens":     float64(usage.PromptTokens),
			"completion_tokens": float64(usage.CompletionTokens),
			"total_tokens":      float64(usage.PromptTokens + usage.CompletionTokens),
		}
		usd, err := expressionUSD(p, vars)
		if err == nil {
			return int64(usd * float64(common.QuotaPerUSD) * p.EffectiveRatio() / float64(common.QuotaPerUSD) * 1e6)
		}
		return InvalidPricingQuota
	}
	if p.IsPerCall() {
		return int64(p.ModelPriceUSD * p.EffectiveRatio() * 1e6)
	}
	// Token billing path: same formula as tokenUsageQuota but in micro-USD.
	promptTokens := max64(usage.PromptTokens, 0)
	completionTokens := max64(usage.CompletionTokens, 0)
	cached := usage.CachedTokens()
	inputAudio := usage.InputAudioTokens()
	textInput := promptTokens - cached - inputAudio
	if textInput < 0 {
		textInput = 0
	}
	outputAudio := usage.OutputAudioTokens()
	textOutput := completionTokens - outputAudio
	if textOutput < 0 {
		textOutput = 0
	}
	effectiveInput := float64(textInput) + float64(cached)*p.CacheRatio + float64(inputAudio)*p.AudioRatio
	effectiveOutput := float64(textOutput)*p.CompletionRatio + float64(outputAudio)*p.AudioRatio
	microUSD := (effectiveInput + effectiveOutput) * p.ModelRatio * p.EffectiveRatio()
	return int64(microUSD)
}

// QuotaToMicroUSD converts an integer quota amount to micro-USD using the
// platform's QuotaPerUSD constant. Used for unit-based billing paths where
// the caller already computed the final quota.
func QuotaToMicroUSD(quota int64) int64 {
	micro := new(big.Int).Quo(common.QuotaMoney(quota, 0), big.NewInt(1000))
	if !micro.IsInt64() {
		if micro.Sign() < 0 {
			return math.MinInt64
		}
		return math.MaxInt64
	}
	return micro.Int64()
}
