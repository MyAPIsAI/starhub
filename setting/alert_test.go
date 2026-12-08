package setting

import "testing"

func TestAlertOptionsLifecycleAndValidation(t *testing.T) {
	ResetAlertToDefaults()
	t.Cleanup(ResetAlertToDefaults)

	keys := AlertOptionKeys()
	if len(keys) != 2 {
		t.Fatalf("len(AlertOptionKeys) = %d, want 2", len(keys))
	}
	for _, k := range keys {
		if !IsAlertOptionKey(k) {
			t.Fatalf("IsAlertOptionKey(%q) = false, want true", k)
		}
	}
	if IsAlertOptionKey("not_an_alert_key") {
		t.Fatal("expected not_an_alert_key to return false")
	}

	// Quoted JSON webhook URL is unmarshaled cleanly.
	if err := UpdateAlert(OptionKeyAlertWebhookURL, `"https://hooks.example.com/a"`); err != nil {
		t.Fatalf("UpdateAlert(quoted webhook) failed: %v", err)
	}
	if got := AlertWebhookURLValue(); got != "https://hooks.example.com/a" {
		t.Fatalf("AlertWebhookURLValue = %q, want https://hooks.example.com/a", got)
	}

	// Unquoted raw webhook URL is also accepted.
	if err := UpdateAlert(OptionKeyAlertWebhookURL, "https://hooks.example.com/raw"); err != nil {
		t.Fatalf("UpdateAlert(raw webhook) failed: %v", err)
	}
	if got, err := SnapshotAlert(OptionKeyAlertWebhookURL); err != nil || got != `"https://hooks.example.com/raw"` {
		t.Fatalf("SnapshotAlert(webhook) = (%q, %v), want quoted raw URL", got, err)
	}

	// Valid error rate update and snapshot.
	if err := UpdateAlert(OptionKeyAlertErrorRate, "0.35"); err != nil {
		t.Fatalf("UpdateAlert(error_rate) failed: %v", err)
	}
	if got := AlertErrorRateValue(); got != 0.35 {
		t.Fatalf("AlertErrorRateValue = %v, want 0.35", got)
	}
	if got, err := SnapshotAlert(OptionKeyAlertErrorRate); err != nil || got != "0.35" {
		t.Fatalf("SnapshotAlert(error_rate) = (%q, %v), want (0.35, nil)", got, err)
	}

	// Out-of-range or malformed error rates and unknown keys are rejected.
	for _, bad := range []string{"-0.01", "1.01", `"high"`} {
		if err := UpdateAlert(OptionKeyAlertErrorRate, bad); err == nil {
			t.Fatalf("expected UpdateAlert(error_rate, %s) to fail", bad)
		}
	}
	if err := UpdateAlert("unknown_alert", "0.5"); err == nil {
		t.Fatal("expected unknown alert key update to fail")
	}
	if _, err := SnapshotAlert("unknown_alert"); err == nil {
		t.Fatal("expected unknown alert key snapshot to fail")
	}

	ResetAlertToDefaults()
	if AlertWebhookURLValue() != "" || AlertErrorRateValue() != 0 {
		t.Fatalf("defaults not restored: url=%q rate=%v", AlertWebhookURLValue(), AlertErrorRateValue())
	}
}
