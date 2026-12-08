package setting

import "testing"

func TestAffiliateOptionsLifecycleAndValidation(t *testing.T) {
	ResetAffiliateToDefaults()
	t.Cleanup(ResetAffiliateToDefaults)

	keys := AffiliateOptionKeys()
	if len(keys) != 2 {
		t.Fatalf("len(AffiliateOptionKeys) = %d, want 2", len(keys))
	}
	for _, k := range keys {
		if !IsAffiliateOptionKey(k) {
			t.Fatalf("IsAffiliateOptionKey(%q) = false, want true", k)
		}
	}
	if IsAffiliateOptionKey("unknown_key") {
		t.Fatal("expected unknown_key not to be an affiliate option key")
	}

	// Verify defaults.
	if got := AffRebateRatioValue(); got != 0.1 {
		t.Fatalf("default AffRebateRatioValue = %v, want 0.1", got)
	}
	if got := AffRegisterBonusValue(); got != 0 {
		t.Fatalf("default AffRegisterBonusValue = %d, want 0", got)
	}

	// Valid updates and snapshots.
	if err := UpdateAffiliate(OptionKeyAffRebateRatio, "0.25"); err != nil {
		t.Fatalf("UpdateAffiliate(ratio) failed: %v", err)
	}
	if err := UpdateAffiliate(OptionKeyAffRegisterBonus, "500"); err != nil {
		t.Fatalf("UpdateAffiliate(bonus) failed: %v", err)
	}
	if got, err := SnapshotAffiliate(OptionKeyAffRebateRatio); err != nil || got != "0.25" {
		t.Fatalf("SnapshotAffiliate(ratio) = (%q, %v), want (0.25, nil)", got, err)
	}
	if got, err := SnapshotAffiliate(OptionKeyAffRegisterBonus); err != nil || got != "500" {
		t.Fatalf("SnapshotAffiliate(bonus) = (%q, %v), want (500, nil)", got, err)
	}

	// Invalid values must be rejected without mutating state.
	for _, bad := range []string{"-0.1", "1.5", `"abc"`} {
		if err := UpdateAffiliate(OptionKeyAffRebateRatio, bad); err == nil {
			t.Fatalf("expected UpdateAffiliate(ratio, %s) to fail", bad)
		}
	}
	for _, bad := range []string{"-1", "12.5", `"abc"`} {
		if err := UpdateAffiliate(OptionKeyAffRegisterBonus, bad); err == nil {
			t.Fatalf("expected UpdateAffiliate(bonus, %s) to fail", bad)
		}
	}
	if err := UpdateAffiliate("bad_key", "1"); err == nil {
		t.Fatal("expected unknown key update to fail")
	}
	if _, err := SnapshotAffiliate("bad_key"); err == nil {
		t.Fatal("expected unknown key snapshot to fail")
	}

	// Reset restores compiled-in defaults.
	ResetAffiliateToDefaults()
	if AffRebateRatioValue() != 0.1 || AffRegisterBonusValue() != 0 {
		t.Fatalf("defaults not restored: ratio=%v bonus=%d", AffRebateRatioValue(), AffRegisterBonusValue())
	}
}
