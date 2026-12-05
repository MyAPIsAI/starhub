package config

import (
	"strconv"
	"sync/atomic"

	"starhub/internal/hardfailure"
)

type HardFailureRuleSnapshot struct {
	Rule       hardfailure.Rule
	Generation uint64
}

var hardFailureSnapshot atomic.Pointer[HardFailureRuleSnapshot]

func CurrentHardFailureRule() HardFailureRuleSnapshot {
	if snapshot := hardFailureSnapshot.Load(); snapshot != nil {
		return *snapshot
	}
	return HardFailureRuleSnapshot{Rule: hardfailure.DefaultRule()}
}

func IsHardFailureOption(key string) bool {
	return key == OptionHardFailureThreshold || key == OptionHardFailureWindow
}

// Publish both values as a single generation, including when a rule is rolled back.
func ApplyHardFailureOptions(values map[string]string) error {
	mu.Lock()
	defer mu.Unlock()
	current := CurrentHardFailureRule()
	next := current
	for _, key := range []string{OptionHardFailureThreshold, OptionHardFailureWindow} {
		if value, ok := values[key]; ok {
			normalized, err := NormalizeOption(key, value)
			if err != nil {
				return err
			}
			n, _ := strconv.Atoi(normalized)
			if key == OptionHardFailureThreshold {
				next.Rule.Failures = n
			} else {
				next.Rule.WindowSeconds = n
			}
		}
	}
	if next.Rule != current.Rule {
		next.Generation++
		hardFailureSnapshot.Store(&next)
	}
	return nil
}
