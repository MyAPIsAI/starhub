package controller

import (
	"starhub/common"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/dto"
)

func (f *relayFlow) channelPrice(ch *model.Channel, usage *relay.Usage) *relay.PriceData {
	price := *f.req.priceFor(f.settleGroup())
	policy := ch.BillingPolicy
	price.ChannelBillingPolicy = &policy
	if usage != nil {
		facts := f.sw.billingFacts
		facts.Interrupted = facts.Interrupted || f.sw.writeError != nil || f.ctx.Err() != nil && !f.sw.responseCompleted
		usage.ResponseFacts = &facts
	}
	return &price
}

func responsePolicyFacts(response responseAccounting, text string, complete bool) common.ResponseBillingFacts {
	reason, code := "", ""
	if response.IncompleteDetails != nil {
		reason = response.IncompleteDetails.Reason
	}
	if response.Error != nil {
		code = response.Error.Code
	}
	return dto.ResponsesBillingFacts(response.Output, response.Status, reason, code, text, complete)
}

func (w *statusWriter) RecordBillingFacts(facts common.ResponseBillingFacts) {
	w.billingFacts.Observed = w.billingFacts.Observed || facts.Observed
	w.billingFacts.Complete = w.billingFacts.Complete || facts.Complete
	w.billingFacts.HasOutput = w.billingFacts.HasOutput || facts.HasOutput
	w.billingFacts.Filtered = w.billingFacts.Filtered || facts.Filtered
	w.billingFacts.Interrupted = w.billingFacts.Interrupted || facts.Interrupted
}
