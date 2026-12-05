package hardfailure

import (
	"github.com/google/uuid"
	"testing"
	"time"
)

func TestModesAndThresholdConfiguration(t *testing.T) {
	env := map[string]string{}
	get := func(k string) string { return env[k] }
	if mode, err := Mode(get); err != nil || mode != "off" {
		t.Fatal("standalone mode", mode, err)
	}
	env["RESOURCE_CATALOG_NOTIFY_URL"] = "http://resource"
	for _, tc := range []struct {
		explicit, legacy, want string
		invalid                bool
	}{{"", "", "threshold", false}, {"", "0", "off", false}, {"", "1", "stream", false}, {"threshold", "1", "threshold", false}, {"off", "1", "off", false}, {"true", "1", "invalid", true}} {
		env["ROUTING_HARD_FAILURE_REPORT_MODE"], env["ROUTING_HARD_FAILURE_STREAM_ENABLED"] = tc.explicit, tc.legacy
		mode, err := Mode(get)
		if mode != tc.want || (err != nil) != tc.invalid {
			t.Fatalf("mode %q: %q %v", tc.explicit, mode, err)
		}
	}
	if rule, err := LoadRule(get); err != nil || rule != (Rule{5, 300}) {
		t.Fatal(rule, err)
	}
	env["ROUTING_HARD_FAILURE_THRESHOLD"] = "1"
	if _, err := LoadRule(get); err == nil {
		t.Fatal("unsafe threshold accepted")
	}
}

func TestSparseAlertContractFencesRecoveryAndEvidence(t *testing.T) {
	now := time.Now()
	a := Alert{Contract: Contract, Identity: Identity{Source: "talen", Node: "node", ResourceKey: "1:m", EndpointGeneration: "g", RecoveryEpoch: 1, PolicyFingerprint: "p"}, EpisodeID: uuid.NewString(), ContinuityID: uuid.NewString(), Rule: Rule{2, 60}, Sequence: 1, Kind: "raised", FirstFailureAt: now.Add(-time.Second).UnixMilli(), RaisedAt: now.Add(-time.Millisecond).UnixMilli()}
	a.ObservedAt, a.RuleFingerprint, a.EventID = a.RaisedAt, a.Rule.Fingerprint(), EventID(a.EpisodeID, 1)
	a.Evidence = []Proof{{uuid.NewString(), a.FirstFailureAt - 1, a.FirstFailureAt, 503}, {uuid.NewString(), a.RaisedAt - 1, a.RaisedAt, 504}}
	if err := a.Validate(now); err != nil {
		t.Fatal(err)
	}
	a.Evidence[0].Status = 429
	if a.Validate(now) == nil {
		t.Fatal("rate limit counted as hard failure")
	}
	a.Kind, a.Sequence, a.EventID = "recovered", 2, EventID(a.EpisodeID, 2)
	a.ObservedAt = now.Add(time.Second).UnixMilli()
	a.Evidence = []Proof{{uuid.NewString(), a.RaisedAt, a.ObservedAt, 200}}
	if a.Validate(now) == nil {
		t.Fatal("pre-existing success recovered a newer failure")
	}
	a.Evidence[0].StartedAt++
	if err := a.Validate(now); err != nil {
		t.Fatal(err)
	}
}
