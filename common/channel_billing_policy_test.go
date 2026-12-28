package common

import "testing"

func TestChannelBillingPolicyRequiresObservedConditions(t *testing.T) {
	all := ChannelBillingPolicy{EmptyResponse: true, ContentFiltered: true, Interrupted: true}
	for _, tc := range []struct {
		name  string
		facts ResponseBillingFacts
		want  string
	}{
		{"unknown", ResponseBillingFacts{}, ""},
		{"unfinished empty", ResponseBillingFacts{Observed: true}, ""},
		{"complete empty", ResponseBillingFacts{Observed: true, Complete: true}, "empty_response"},
		{"tool or text output", ResponseBillingFacts{Observed: true, Complete: true, HasOutput: true}, ""},
		{"length completion", ResponseBillingFacts{Observed: true, Complete: true, HasOutput: true}, ""},
		{"filter precedence", ResponseBillingFacts{Observed: true, Complete: true, Filtered: true, Interrupted: true}, "content_filtered"},
		{"interrupted partial", ResponseBillingFacts{Observed: true, HasOutput: true, Interrupted: true}, "interrupted"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := all.Exemption(tc.facts); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
			if got := (ChannelBillingPolicy{}).Exemption(tc.facts); got != "" {
				t.Fatal("legacy policy changed", got)
			}
		})
	}
}
