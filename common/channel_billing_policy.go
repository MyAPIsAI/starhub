package common

import "strings"

// ChannelBillingPolicy contains opt-in customer billing exemptions.
// Zero values retain the existing settlement contract.
type ChannelBillingPolicy struct {
	EmptyResponse   bool `json:"empty_response"`
	ContentFiltered bool `json:"content_filtered"`
	Interrupted     bool `json:"interrupted"`
}

// ResponseBillingFacts are gateway observations, never upstream-supplied usage fields.
type ResponseBillingFacts struct {
	Observed    bool `json:"observed"`
	Complete    bool `json:"complete"`
	HasOutput   bool `json:"has_output"`
	Filtered    bool `json:"filtered"`
	Interrupted bool `json:"interrupted"`
}

func ObserveResponseBilling(target any, facts ResponseBillingFacts) {
	if observer, ok := target.(interface{ RecordBillingFacts(ResponseBillingFacts) }); ok {
		observer.RecordBillingFacts(facts)
	}
}

func FilteredFinish(reason string) bool { return reason == "content_filter" || reason == "refusal" }

func FilteredProviderCode(code string) bool {
	switch strings.ToLower(code) {
	case "content_filter", "content_policy_violation", "moderation_blocked", "safety", "sensitive_content_detected", "sensitivecontentdetected", "inputtextsensitivecontentdetected", "inputimagesensitivecontentdetected", "outputvideosensitivecontentdetected", "content_filter_error":
		return true
	default:
		return false
	}
}

func (p ChannelBillingPolicy) Exemption(f ResponseBillingFacts) string {
	if !f.Observed {
		return ""
	}
	switch {
	case p.ContentFiltered && f.Filtered:
		return "content_filtered"
	case p.Interrupted && f.Interrupted:
		return "interrupted"
	case p.EmptyResponse && f.Complete && !f.HasOutput:
		return "empty_response"
	default:
		return ""
	}
}
