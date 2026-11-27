package controller

import (
	"encoding/json"
	"starhub/metric"
)

type responseFailure struct {
	Code string `json:"code"`
	Type string `json:"type"`
}

// Error details vary between compatible providers. Unrecognized details cannot
// turn an explicit failed terminal into a parse error excluded from statistics.
func (e *responseFailure) UnmarshalJSON(data []byte) error {
	*e = responseFailure{}
	var fields map[string]json.RawMessage
	if json.Unmarshal(data, &fields) == nil {
		_ = json.Unmarshal(fields["code"], &e.Code)
		_ = json.Unmarshal(fields["type"], &e.Type)
	}
	return nil
}

// responsesResourceResult classifies provider facts without controlling whether
// the relay retries, passes through the terminal object, or settles usage.
func responsesResourceResult(response responseAccounting) metric.ResourceResult {
	switch response.Status {
	case "completed":
		if response.Error != nil {
			return metric.ResourceUnknown
		}
		return metric.ResourceSuccess
	case "incomplete":
		if response.IncompleteDetails == nil || response.IncompleteDetails.Reason == "" || response.IncompleteDetails.Reason == "max_output_tokens" {
			return metric.ResourceSuccess
		}
		if response.IncompleteDetails.Reason == "content_filter" {
			return metric.ResourceCustomerError
		}
		return metric.ResourceUnknown
	case "cancelled":
		return metric.ResourceCancelled
	case "failed":
		if response.Error != nil {
			for _, code := range []string{response.Error.Code, response.Error.Type} {
				switch code {
				case "invalid_request_error", "invalid_argument", "invalid_prompt", "context_length_exceeded", "content_policy_violation", "content_filter":
					return metric.ResourceCustomerError
				}
			}
		}
		return metric.ResourceFailure
	default:
		return metric.ResourceUnknown
	}
}
