package model

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

func TestRegionFeaturePatchPreservesConfigurationAndHistory(t *testing.T) {
	newTestDB(t)
	t.Setenv("STARHUB_REGION_PROFILE", "feature-region")
	profile := &RegionProfile{ID: "feature-region", Name: "Saved region", DefaultLanguage: "ar", SupportedLanguages: "ar,en", Currency: "AED", Timezone: "Asia/Dubai", CountryCode: "AE", AllowedVendors: "OpenAI", AllowedModels: "retained-model", AuthPlugins: "password,email", PaymentPlugins: "mock", LegalVersion: "retained-version", FeatureFlags: `{"future_flag":false}`, Enabled: true}
	if err := SaveRegionProfile(profile, -1); err != nil {
		t.Fatal(err)
	}
	got, err := SaveActiveRegionFeatures(context.Background(), profile.ID, 0, map[string]bool{"registration": false}, 123)
	if err != nil {
		t.Fatal(err)
	}
	if got.Revision != 1 || got.Currency != "AED" || got.AllowedModels != "retained-model" || got.AuthPlugins != "password,email" || got.LegalVersion != "retained-version" {
		t.Fatalf("unrelated fields changed: %+v", got)
	}
	var flags map[string]bool
	if err := json.Unmarshal([]byte(got.FeatureFlags), &flags); err != nil {
		t.Fatal(err)
	}
	if flags["registration"] || flags["future_flag"] || len(flags) != 2 {
		t.Fatalf("incorrect merged flags: %+v", flags)
	}
	rows, err := ReadRegionFeatureHistory(context.Background(), profile.ID)
	if err != nil || len(rows) != 2 || rows[0].Revision != 1 || rows[0].ActorID != 123 || rows[1].Revision != 0 || rows[1].Kind != "observed" {
		t.Fatalf("incorrect history: %+v %v", rows, err)
	}
	if _, err := SaveActiveRegionFeatures(context.Background(), profile.ID, 0, map[string]bool{"payments": false}, 123); !errors.Is(err, ErrRegionFeatureConflict) {
		t.Fatalf("stale revision accepted: %v", err)
	}
	if _, err := SaveActiveRegionFeatures(context.Background(), "other-region", 1, map[string]bool{"payments": false}, 123); !errors.Is(err, ErrRegionFeatureConflict) {
		t.Fatalf("wrong deployment accepted: %v", err)
	}
	if _, err := SaveActiveRegionFeatures(context.Background(), profile.ID, 1, map[string]bool{"made_up_feature": false}, 123); err == nil {
		t.Fatal("unsupported feature accepted")
	}
	if _, err := SaveActiveRegionFeatures(context.Background(), profile.ID, 1, map[string]bool{"registration": false}, 123); err == nil {
		t.Fatal("no-op created a revision")
	}
	rows, err = ReadRegionFeatureHistory(context.Background(), profile.ID)
	if err != nil || len(rows) != 2 {
		t.Fatal("rejected changes inserted history")
	}
}

func TestRegionFeatureHistoryFailureRollsBackConfiguration(t *testing.T) {
	newTestDB(t)
	t.Setenv("STARHUB_REGION_PROFILE", "rollback-region")
	profile := &RegionProfile{ID: "rollback-region", Name: "Rollback", Enabled: true}
	if err := SaveRegionProfile(profile, -1); err != nil {
		t.Fatal(err)
	}
	if err := DB.Migrator().DropTable(&RegionFeatureRevision{}); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveActiveRegionFeatures(context.Background(), profile.ID, 0, map[string]bool{"relay": false}, 1); err == nil {
		t.Fatal("history failure was ignored")
	}
	got, err := GetRegionProfile(profile.ID)
	if err != nil || got.Revision != 0 || !got.FeatureEnabled("relay") {
		t.Fatalf("history failure changed policy: %+v %v", got, err)
	}
}

func TestRegionFeatureHistoryDoesNotLeakIntoRecreatedProfile(t *testing.T) {
	newTestDB(t)
	t.Setenv("STARHUB_REGION_PROFILE", "recreated")
	for _, id := range []string{"recreated", "other"} {
		if err := SaveRegionProfile(&RegionProfile{ID: id, Name: id, Enabled: true}, -1); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := SaveActiveRegionFeatures(context.Background(), "recreated", 0, map[string]bool{"relay": false}, 1); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STARHUB_REGION_PROFILE", "other")
	if err := DeleteRegionProfile("recreated"); err != nil {
		t.Fatal(err)
	}
	rows, err := ReadRegionFeatureHistory(context.Background(), "recreated")
	if err != nil || len(rows) != 0 {
		t.Fatalf("deleted profile retained snapshots: %+v %v", rows, err)
	}
	if err := SaveRegionProfile(&RegionProfile{ID: "recreated", Name: "Recreated", Enabled: true}, -1); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STARHUB_REGION_PROFILE", "recreated")
	if _, err := SaveActiveRegionFeatures(context.Background(), "recreated", 0, map[string]bool{"email": false}, 2); err != nil {
		t.Fatalf("recreated profile cannot save features: %v", err)
	}
}
