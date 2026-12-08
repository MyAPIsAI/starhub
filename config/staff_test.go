package config

import "testing"

func TestConfigureStaffSetupModes(t *testing.T) {
	prev := StaffOpenSourceSetup()
	t.Cleanup(func() { staffOpenSource.Store(prev) })

	if err := ConfigureStaffSetup("opensource"); err != nil {
		t.Fatalf("ConfigureStaffSetup(opensource) failed: %v", err)
	}
	if !StaffOpenSourceSetup() {
		t.Fatal("expected StaffOpenSourceSetup=true for opensource mode")
	}

	if err := ConfigureStaffSetup("commercial"); err != nil {
		t.Fatalf("ConfigureStaffSetup(commercial) failed: %v", err)
	}
	if StaffOpenSourceSetup() {
		t.Fatal("expected StaffOpenSourceSetup=false for commercial mode")
	}

	if err := ConfigureStaffSetup(""); err != nil {
		t.Fatalf("ConfigureStaffSetup(empty) failed: %v", err)
	}
	if err := ConfigureStaffSetup("enterprise"); err == nil {
		t.Fatal("expected unsupported setup mode to fail")
	}
}

func TestConfigureSnapshotSourceValidation(t *testing.T) {
	prev := snapshotSource.Load()
	t.Cleanup(func() { snapshotSource.Store(prev) })

	// Valid HTTPS and loopback HTTP sources succeed.
	if err := ConfigureSnapshotSource("https://snapshots.example.com/v1", "tok-123"); err != nil {
		t.Fatalf("HTTPS snapshot source failed: %v", err)
	}
	got := ResourceSnapshotSource()
	if got.URL != "https://snapshots.example.com/v1" || got.Token != "tok-123" {
		t.Fatalf("unexpected snapshot source: %+v", got)
	}
	if err := ConfigureSnapshotSource("http://127.0.0.1:8080/snap", "local-tok"); err != nil {
		t.Fatalf("loopback HTTP snapshot source failed: %v", err)
	}
	if err := ConfigureSnapshotSource("http://localhost:8080/snap", "local-tok"); err != nil {
		t.Fatalf("localhost HTTP snapshot source failed: %v", err)
	}

	// Non-loopback HTTP, userinfo, fragment, and CRLF credentials must fail.
	badCases := []struct {
		name, addr, token string
	}{
		{name: "remote_http", addr: "http://snapshots.example.com/v1", token: "tok"},
		{name: "userinfo", addr: "https://user:pass@snapshots.example.com/v1", token: "tok"},
		{name: "fragment", addr: "https://snapshots.example.com/v1#frag", token: "tok"},
		{name: "missing_host", addr: "https:///v1", token: "tok"},
		{name: "crlf_token", addr: "https://snapshots.example.com/v1", token: "tok\r\nX-Injected: 1"},
	}
	for _, tc := range badCases {
		t.Run(tc.name, func(t *testing.T) {
			if err := ConfigureSnapshotSource(tc.addr, tc.token); err == nil {
				t.Fatalf("case %s: expected error for (%q, %q)", tc.name, tc.addr, tc.token)
			}
		})
	}

	// Empty address clears the configured source.
	if err := ConfigureSnapshotSource("", ""); err != nil {
		t.Fatalf("clearing snapshot source failed: %v", err)
	}
	if cleared := ResourceSnapshotSource(); cleared.URL != "" || cleared.Token != "" {
		t.Fatalf("expected cleared snapshot source, got %+v", cleared)
	}
}

func TestStaffIPAllowedDefaultAndConfiguredNetworks(t *testing.T) {
	prev := staffNetworks.Load()
	t.Cleanup(func() { staffNetworks.Store(prev) })

	// Default (nil) permits loopback only, including IPv4-mapped IPv6.
	staffNetworks.Store(nil)
	if !StaffIPAllowed("127.0.0.1") || !StaffIPAllowed("::1") || !StaffIPAllowed("::ffff:127.0.0.1") {
		t.Fatal("expected loopback addresses to be allowed by default")
	}
	if StaffIPAllowed("10.0.0.5") || StaffIPAllowed("not-an-ip") {
		t.Fatal("expected non-loopback and invalid IPs to be rejected by default")
	}

	// Invalid CIDR must be rejected.
	if err := ConfigureStaffNetworks([]string{"not-a-cidr"}); err == nil {
		t.Fatal("expected invalid CIDR to fail")
	}

	// Configured networks restrict access to declared ranges.
	if err := ConfigureStaffNetworks([]string{"10.20.0.0/16", "192.168.1.50"}); err != nil {
		t.Fatalf("ConfigureStaffNetworks failed: %v", err)
	}
	if !StaffIPAllowed("10.20.30.40") || !StaffIPAllowed("192.168.1.50") {
		t.Fatal("expected IPs inside configured ranges to be allowed")
	}
	if StaffIPAllowed("127.0.0.1") || StaffIPAllowed("10.21.0.1") {
		t.Fatal("expected IPs outside configured ranges to be rejected")
	}
}
