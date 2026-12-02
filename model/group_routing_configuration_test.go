package model

import (
	"errors"
	"starhub/setting"
	"testing"
)

func TestVersionedGroupRoutingEnforcesTierQualityAndOrdinaryFallback(t *testing.T) {
	_, _ = scoredFixture(t, 2)
	group := ServiceGroupConfig{GroupID: "default", Name: "Default", Multiplier: "1", Enabled: true}
	if err := UpsertServiceGroup(&group); err != nil {
		t.Fatal(err)
	}
	if err := setting.UpdateResourceProviderMode(setting.OptionKeyResourceProviderMode, setting.ResourceProviderModeLocal); err != nil {
		t.Fatal(err)
	}
	tier := 11
	policy, err := SaveRoutingGroupPolicyIfRevision(t.Context(), RoutingGroupPolicy{GroupID: "default", PriceTier: &tier, MinimumQuality: "S1", MaxResourceRatio: "1", RequireScored: true}, group.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := GetSatisfiedChannel("default", "test-model"); !errors.Is(err, ErrNoChannel) {
		t.Fatal("wrong tier or ordinary fallback bypassed policy", err)
	}
	tier = 10
	policy.PriceTier = &tier
	if _, err := SaveRoutingGroupPolicyIfRevision(t.Context(), *policy, group.ID, 0); !errors.Is(err, ErrGroupRoutingConflict) {
		t.Fatal("stale routing edit accepted", err)
	}
	policy, err = SaveRoutingGroupPolicyIfRevision(t.Context(), *policy, group.ID, 1)
	if err != nil {
		t.Fatal(err)
	}
	selected, err := GetSatisfiedChannel("default", "test-model")
	if err != nil || selected.RuntimeRoute == nil || selected.RuntimeRoute.Item.PriceTier != 10 {
		t.Fatal("valid scored policy not applied", err)
	}
	policy.MinimumQuality = "S0"
	if _, err := SaveRoutingGroupPolicyIfRevision(t.Context(), *policy, group.ID, 2); err != nil {
		t.Fatal(err)
	}
	if _, err := GetSatisfiedChannel("default", "test-model"); !errors.Is(err, ErrNoChannel) {
		t.Fatal("quality floor bypassed", err)
	}
	if enabled, err := AnyGroupRequiresScored([]string{"default"}); err != nil || !enabled {
		t.Fatal("relay policy gate missing", err)
	}
}
