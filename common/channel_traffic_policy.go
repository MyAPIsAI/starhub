package common

import "errors"

// ChannelTrafficPolicy applies to gateway HTTP attempts, not task execution time.
// Zero values retain the existing gateway deadlines and admission behavior.
type ChannelTrafficPolicy struct {
	MaxConcurrency          int `json:"max_concurrency"`
	FirstByteTimeoutMS      int `json:"first_byte_timeout_ms"`
	TotalTimeoutMS          int `json:"total_timeout_ms"`
	SlowResponseThresholdMS int `json:"slow_response_threshold_ms"`
	SlowResponseConsecutive int `json:"slow_response_consecutive"`
	CooldownSeconds         int `json:"cooldown_seconds"`
}

func (p ChannelTrafficPolicy) Validate() error {
	if p.MaxConcurrency < 0 || p.MaxConcurrency > 100000 || p.FirstByteTimeoutMS < 0 || p.FirstByteTimeoutMS > 300000 || p.TotalTimeoutMS < 0 || p.TotalTimeoutMS > 300000 || p.SlowResponseThresholdMS < 0 || p.SlowResponseThresholdMS > 300000 || p.SlowResponseConsecutive < 0 || p.SlowResponseConsecutive > 10000 || p.CooldownSeconds < 0 || p.CooldownSeconds > 86400 {
		return errors.New("invalid channel concurrency or timeout settings")
	}
	return nil
}

func (p ChannelTrafficPolicy) SlowProtectionEnabled() bool {
	return p.SlowResponseThresholdMS > 0 && p.SlowResponseConsecutive > 0 && p.CooldownSeconds > 0
}
