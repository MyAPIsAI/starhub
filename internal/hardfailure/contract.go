// Package hardfailure defines metadata-only, node-local threshold alerts.
package hardfailure

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
)

const Contract = "hard-failure-streak-v2"

// LegacyContract also namespaces the stable rule fingerprints and event IDs.
const LegacyContract = "hard-failure-streak-v1"
const Path = "/internal/routing/hard-failure-alerts"
const MaxPayload = 64 << 10

type Rule struct {
	Failures      int `json:"failures"`
	WindowSeconds int `json:"window_seconds"`
}

func (r Rule) Valid() bool {
	return r.Failures >= 2 && r.Failures <= 100 && r.WindowSeconds >= 1 && r.WindowSeconds <= 86400
}
func (r Rule) Fingerprint() string {
	b, _ := json.Marshal(r)
	h := sha256.Sum256(append([]byte(LegacyContract+"\n"), b...))
	return hex.EncodeToString(h[:])
}

func DefaultRule() Rule { return Rule{Failures: 5, WindowSeconds: 300} }

func LoadRule(getenv func(string) string) (Rule, error) {
	r := DefaultRule()
	for key, value := range map[string]*int{"ROUTING_HARD_FAILURE_THRESHOLD": &r.Failures, "ROUTING_HARD_FAILURE_THRESHOLD_WINDOW_SECONDS": &r.WindowSeconds} {
		if raw := getenv(key); raw != "" {
			n, err := strconv.Atoi(raw)
			if err != nil {
				return r, errors.New("invalid hard failure threshold configuration")
			}
			*value = n
		}
	}
	if !r.Valid() {
		return r, errors.New("invalid hard failure threshold configuration")
	}
	return r, nil
}

func Mode(getenv func(string) string) (string, error) {
	mode := getenv("ROUTING_HARD_FAILURE_REPORT_MODE")
	if mode == "" {
		switch getenv("ROUTING_HARD_FAILURE_STREAM_ENABLED") {
		case "1":
			return "stream", nil
		case "":
			if getenv("RESOURCE_CATALOG_NOTIFY_URL") != "" {
				return "threshold", nil
			}
		}
		return "off", nil
	}
	switch mode {
	case "off", "stream", "threshold":
		return mode, nil
	}
	return "invalid", errors.New("invalid hard failure reporting mode")
}

type Identity struct {
	Source             string `json:"source"`
	Node               string `json:"node"`
	ResourceKey        string `json:"resource_key"`
	EndpointGeneration string `json:"endpoint_generation"`
	RecoveryEpoch      int64  `json:"recovery_epoch"`
	PolicyFingerprint  string `json:"policy_fingerprint"`
}

func (i Identity) Key() string {
	b, _ := json.Marshal(i)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func safe(value string, limit int) bool {
	return value != "" && len(value) <= limit && strings.TrimSpace(value) == value && !strings.ContainsFunc(value, unicode.IsControl)
}

func ValidNode(node string) bool { return safe(node, 128) }

func (i Identity) Valid() bool {
	channel, model, found := strings.Cut(i.ResourceKey, ":")
	n, err := strconv.ParseInt(channel, 10, 64)
	return safe(i.Source, 128) && ValidNode(i.Node) && safe(i.ResourceKey, 255) && found && err == nil && n > 0 && safe(model, 128) && safe(i.EndpointGeneration, 64) && i.RecoveryEpoch > 0 && safe(i.PolicyFingerprint, 64)
}

// All timestamps are Unix milliseconds. Evidence is bounded and body-free.
type Proof struct {
	AttemptID string `json:"attempt_id"`
	StartedAt int64  `json:"started_at"`
	EndedAt   int64  `json:"ended_at"`
	Status    int    `json:"status"`
}

func IsHardStatus(status int) bool {
	switch status {
	case 408, 500, 502, 503, 504:
		return true
	}
	return false
}

type Alert struct {
	Contract string `json:"contract"`
	Identity
	EventID         string  `json:"event_id"`
	EpisodeID       string  `json:"episode_id"`
	ContinuityID    string  `json:"continuity_id"`
	Sequence        int     `json:"sequence"`
	Kind            string  `json:"kind"`
	Rule            Rule    `json:"rule"`
	RuleFingerprint string  `json:"rule_fingerprint"`
	FirstFailureAt  int64   `json:"first_failure_at"`
	RaisedAt        int64   `json:"raised_at"`
	ObservedAt      int64   `json:"observed_at"`
	Evidence        []Proof `json:"evidence"`
}

func EventID(episode string, sequence int) string {
	h := sha256.Sum256([]byte(LegacyContract + "\n" + episode + "\n" + strconv.Itoa(sequence)))
	return hex.EncodeToString(h[:])
}

func (a Alert) Validate(now time.Time) error {
	invalid := errors.New("invalid hard failure alert")
	switch a.Contract {
	case Contract:
		if a.Source != a.Node {
			return invalid
		}
	case LegacyContract:
	default:
		return invalid
	}
	if !a.Identity.Valid() || !a.Rule.Valid() || a.RuleFingerprint != a.Rule.Fingerprint() || a.FirstFailureAt <= 0 || a.RaisedAt < a.FirstFailureAt || a.RaisedAt-a.FirstFailureAt > int64(a.Rule.WindowSeconds)*1000 || a.ObservedAt < a.RaisedAt || a.ObservedAt > now.Add(time.Minute).UnixMilli() {
		return invalid
	}
	for _, id := range []string{a.EpisodeID, a.ContinuityID} {
		if _, err := uuid.Parse(id); err != nil {
			return invalid
		}
	}
	if a.EventID != EventID(a.EpisodeID, a.Sequence) {
		return invalid
	}
	if a.Kind == "raised" {
		if a.Sequence != 1 || a.ObservedAt != a.RaisedAt || len(a.Evidence) != a.Rule.Failures {
			return invalid
		}
	} else if a.Kind == "recovered" {
		if a.Sequence != 2 || len(a.Evidence) != 1 {
			return invalid
		}
	} else {
		return invalid
	}
	seen := map[string]bool{}
	previousEnd := int64(0)
	for _, p := range a.Evidence {
		if _, err := uuid.Parse(p.AttemptID); err != nil {
			return invalid
		}
		if seen[p.AttemptID] || p.StartedAt <= 0 || p.EndedAt < p.StartedAt || p.EndedAt > a.ObservedAt {
			return invalid
		}
		seen[p.AttemptID] = true
		if p.EndedAt < previousEnd {
			return invalid
		}
		previousEnd = p.EndedAt
		if a.Kind == "raised" && (!IsHardStatus(p.Status) || p.EndedAt < a.FirstFailureAt || p.EndedAt > a.RaisedAt) {
			return invalid
		}
		if a.Kind == "recovered" && (p.Status < 200 || p.Status >= 300 || p.StartedAt <= a.RaisedAt) {
			return invalid
		}
	}
	if a.Kind == "raised" && (a.Evidence[0].EndedAt != a.FirstFailureAt || a.Evidence[len(a.Evidence)-1].EndedAt != a.RaisedAt) {
		return invalid
	}
	if a.Kind == "recovered" && a.Evidence[0].EndedAt != a.ObservedAt {
		return invalid
	}
	return nil
}

type Ack struct {
	EventID     string `json:"event_id"`
	Accepted    bool   `json:"accepted"`
	Disposition string `json:"disposition"`
}
