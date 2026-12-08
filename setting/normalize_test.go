package setting

import (
	"strconv"
	"testing"
)

func TestNormalizeOptionValidCases(t *testing.T) {
	cases := []struct {
		name  string
		key   string
		value string
		want  string
	}{
		{name: "aff_rebate_ratio", key: OptionKeyAffRebateRatio, value: "0.2500", want: "0.25"},
		{name: "alert_error_rate", key: OptionKeyAlertErrorRate, value: "0.5", want: "0.5"},
		{name: "aff_register_bonus", key: OptionKeyAffRegisterBonus, value: "100", want: "100"},
		{name: "alert_webhook_raw", key: OptionKeyAlertWebhookURL, value: "https://hooks.example.com/x", want: `"https://hooks.example.com/x"`},
		{name: "alert_webhook_quoted", key: OptionKeyAlertWebhookURL, value: `"https://hooks.example.com/y"`, want: `"https://hooks.example.com/y"`},
		{name: "affinity_enabled", key: OptionKeyRoutingAffinityEnabled, value: "true", want: "true"},
		{name: "affinity_prefix_cache", key: OptionKeyRoutingAffinityPrefixCache, value: "false", want: "false"},
		{name: "affinity_ttl_normal", key: OptionKeyRoutingAffinityTTL, value: "300", want: "300"},
		{name: "affinity_ttl_clamped", key: OptionKeyRoutingAffinityTTL, value: "99999999", want: strconv.FormatInt(MaxRoutingAffinityTTLSeconds, 10)},
		{name: "affinity_cooldown_clamped", key: OptionKeyRoutingAffinityCooldown, value: "99999999", want: strconv.FormatInt(MaxRoutingAffinityCooldownSeconds, 10)},
		{name: "affinity_mode_trimmed", key: OptionKeyRoutingAffinityMode, value: "  " + AffinityModeSticky + "  ", want: AffinityModeSticky},
		{name: "affinity_mode_hash", key: OptionKeyRoutingAffinityMode, value: AffinityModeHash, want: AffinityModeHash},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := NormalizeOption(tc.key, tc.value)
			if err != nil {
				t.Fatalf("NormalizeOption(%q, %q) unexpected error: %v", tc.key, tc.value, err)
			}
			if got != tc.want {
				t.Fatalf("NormalizeOption(%q, %q) = %q, want %q", tc.key, tc.value, got, tc.want)
			}
		})
	}
}

func TestNormalizeOptionInvalidCases(t *testing.T) {
	cases := []struct {
		name  string
		key   string
		value string
	}{
		{name: "rebate_above_one", key: OptionKeyAffRebateRatio, value: "1.1"},
		{name: "rebate_negative", key: OptionKeyAlertErrorRate, value: "-0.1"},
		{name: "bonus_negative", key: OptionKeyAffRegisterBonus, value: "-5"},
		{name: "ttl_zero", key: OptionKeyRoutingAffinityTTL, value: "0"},
		{name: "cooldown_negative", key: OptionKeyRoutingAffinityCooldown, value: "-10"},
		{name: "mode_invalid", key: OptionKeyRoutingAffinityMode, value: "random"},
		{name: "bool_invalid", key: OptionKeyRoutingAffinityEnabled, value: "notabool"},
		{name: "unknown_key", key: "nonexistent_option_key", value: "1"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := NormalizeOption(tc.key, tc.value); err == nil {
				t.Fatalf("NormalizeOption(%q, %q) expected error, got nil", tc.key, tc.value)
			}
		})
	}
}
