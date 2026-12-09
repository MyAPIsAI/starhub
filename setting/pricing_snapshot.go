package setting

import (
	"starhub/pkg/pricingtime"
	"starhub/pkg/taskpricing"
	"time"
)

type PricingInputs struct {
	TaskPolicy      *taskpricing.Policy
	Version         int64
	ModelRatio      float64
	HasModelRatio   bool
	CompletionRatio float64
	HasCompletion   bool
	GroupRatio      float64
	GroupGroupRatio float64
	CacheRatio      float64
	AudioRatio      float64
	ModelPriceUSD   float64
	HasModelPrice   bool
	PriceExpr       string
	TimeAdjustment  pricingtime.Adjustment
	TokenAdjustment pricingtime.TokenAdjustment
	TokenRates      pricingtime.TokenRates
	PricingAt       time.Time
	ValidUntil      int64
}

var pricingVersion int64

// CurrentPricingVersion describes the applied snapshot, including when a
// subsequent compatibility backfill has not completed yet.
func CurrentPricingVersion() int64 {
	optionMu.RLock()
	defer optionMu.RUnlock()
	return pricingVersion
}

// ResolveCatalogPricing captures tariffs and group membership at one instant.
func ResolveCatalogPricing(models, groups []string) (map[string]PricingInputs, map[string]float64) {
	optionMu.RLock()
	defer optionMu.RUnlock()
	at := time.Now()
	prices := make(map[string]PricingInputs, len(models))
	for _, name := range models {
		if _, exists := prices[name]; exists {
			continue
		}
		p := resolvePricing(name, "", "", at)
		p.ValidUntil = pricingtime.EarliestChange(timePricing.Load().NextChange(name, at), tokenTimePricing.Load().NextChange(name, at))
		prices[name] = p
	}
	ratios := make(map[string]float64, len(groups))
	for _, group := range groups {
		if ratio, exists := GroupRatioValue(group); exists {
			ratios[group] = ratio
		}
	}
	return prices, ratios
}

// ResolvePricing reads every billing option under one update barrier.
func ResolvePricing(model, group, userGroup string) PricingInputs {
	optionMu.RLock()
	defer optionMu.RUnlock()
	return resolvePricing(model, group, userGroup, time.Now())
}

func ResolvePricingAt(model, group, userGroup string, at time.Time) PricingInputs {
	optionMu.RLock()
	defer optionMu.RUnlock()
	return resolvePricing(model, group, userGroup, at)
}

// ResolvePricingModels gives a catalog response one configuration and instant.
func ResolvePricingModels(models []string, group, userGroup string) map[string]PricingInputs {
	optionMu.RLock()
	defer optionMu.RUnlock()
	at := time.Now()
	result := make(map[string]PricingInputs, len(models))
	for _, model := range models {
		result[model] = resolvePricing(model, group, userGroup, at)
	}
	return result
}

// ResolvePricingGroups captures every eligible billing group under one option
// barrier, so a later retry cannot mix versions of the same request's prices.
func ResolvePricingGroups(model string, groups []string, userGroup string) map[string]PricingInputs {
	optionMu.RLock()
	defer optionMu.RUnlock()
	return resolvePricingGroups(model, groups, userGroup, time.Now())
}

func ResolvePricingGroupsAt(model string, groups []string, userGroup string, at time.Time) map[string]PricingInputs {
	optionMu.RLock()
	defer optionMu.RUnlock()
	return resolvePricingGroups(model, groups, userGroup, at)
}

func resolvePricingGroups(model string, groups []string, userGroup string, at time.Time) map[string]PricingInputs {
	result := make(map[string]PricingInputs, len(groups))
	for _, group := range groups {
		result[group] = resolvePricing(model, group, userGroup, at)
	}
	return result
}

func resolvePricing(model, group, userGroup string, at time.Time) PricingInputs {
	p := PricingInputs{Version: pricingVersion}
	p.TaskPolicy = TaskPricingPolicy(model)
	p.ModelRatio, p.HasModelRatio = LookupModelRatio(model)
	p.CompletionRatio, p.HasCompletion = LookupCompletionRatio(model)
	p.GroupRatio, _ = GroupRatioValue(group)
	if p.GroupRatio <= 0 {
		p.GroupRatio = 1
	}
	p.GroupGroupRatio = 1
	if userGroup != "" && group != "" {
		p.GroupGroupRatio = GroupGroupRatioValue(userGroup, group)
	}
	p.CacheRatio = CacheRatioValue()
	p.AudioRatio = AudioRatioValue()
	p.ModelPriceUSD, p.HasModelPrice = ModelPriceValue(model)
	p.PriceExpr, _ = ModelPriceExpr(model)
	p.TimeAdjustment = TimePricingAt(model, at)
	p.TokenAdjustment, _ = TokenTimePricingAt(model, at)
	if p.TokenAdjustment.WindowID != "" {
		p.TokenRates, _ = pricingtime.NewTokenRates(p.TokenAdjustment.Prices)
	}
	p.PricingAt = at.UTC()
	return p
}
