package setting

import "starhub/pkg/taskpricing"

const OptionKeyModelBillingPolicies = "model_billing_policies"

var taskPolicies = map[string]taskpricing.Policy{}

func TaskPricingPolicy(model string) *taskpricing.Policy {
	priceMu.RLock()
	defer priceMu.RUnlock()
	value, exists := taskPolicies[model]
	if !exists {
		return nil
	}
	return &value
}
