package model

import (
	"errors"
	"testing"
)

func TestRegionRuntimeCASValidationAndLegacySeparation(t *testing.T) {
	newTestDB(t)
	ctx := t.Context()
	profile := &RegionProfile{ID: "default", Name: "Default", Enabled: true}
	if err := SaveRegionProfile(profile, -1); err != nil {
		t.Fatal(err)
	}
	p := DefaultRegionRuntime("default")
	p.BrandName = "Regional Review"
	p.CanonicalOrigin = "https://region.example"
	p.BrowserContentAllowed = false
	p.ResponsesStorageAllowed = false
	p.AsyncContentAllowed = false
	p.SessionTTLSeconds = 600
	p.CookieSameSite = "strict"
	if _, err := SaveRegionRuntime(ctx, p, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveRegionRuntime(ctx, p, 0); !errors.Is(err, ErrRegionRuntimeConflict) {
		t.Fatalf("stale policy: %v", err)
	}
	got, err := ActiveRegionRuntime()
	if err != nil || got.BrowserContentAllowed || got.ResponsesStorageAllowed || got.AsyncContentAllowed || got.SessionTTLSeconds != 600 || got.BrandName != "Regional Review" {
		t.Fatalf("policy not applied: %+v %v", got, err)
	}
	profile.Name = "Updated metadata"
	if err := SaveRegionProfile(profile, profile.Revision); err != nil {
		t.Fatal(err)
	}
	got, _ = ActiveRegionRuntime()
	if got.Revision != 1 || got.BrandName != "Regional Review" {
		t.Fatal("legacy profile write reset runtime policy")
	}
	for _, origin := range []string{"http://unsafe.example", "https://user:secret@example.com", "https://example.com/path", "javascript:alert(1)", "https://:443", "https://::1"} {
		p.CanonicalOrigin = origin
		if _, err := SaveRegionRuntime(ctx, p, 1); err == nil {
			t.Fatalf("unsafe origin accepted: %s", origin)
		}
	}
	if err := InsertTask(&Task{UserID: 1, Platform: "video"}); err == nil {
		t.Fatal("new durable task accepted while disabled")
	}
	p.CanonicalOrigin = "https://EXAMPLE.COM:443/"
	stored, err := SaveRegionRuntime(ctx, p, 1)
	if err != nil || stored.CanonicalOrigin != "https://example.com" {
		t.Fatalf("origin not browser-compatible: %+v %v", stored, err)
	}
}
