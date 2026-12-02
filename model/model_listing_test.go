package model

import (
	"errors"
	"testing"
)

func TestModelListingSurvivesMetadataDeletionAndGuardsNewCalls(t *testing.T) {
	newTestDB(t)
	if err := UpsertModelMeta(&ModelMeta{Model: "listed-model", Tags: "text"}); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveModelListing(t.Context(), "listed-model", false, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveModelListing(t.Context(), "listed-model", true, 0); !errors.Is(err, ErrModelListingConflict) {
		t.Fatal("stale listing accepted", err)
	}
	profile := &RegionProfile{}
	if allowed, err := profile.CheckModel("listed-model"); err != nil || allowed {
		t.Fatal("unlisted model admitted", allowed, err)
	}
	if err := DeleteModelMeta("listed-model"); err != nil {
		t.Fatal(err)
	}
	if allowed, err := profile.CheckModel("listed-model"); err != nil || allowed {
		t.Fatal("metadata deletion reenabled model", allowed, err)
	}
	if _, err := SaveModelListing(t.Context(), "listed-model", true, 1); err != nil {
		t.Fatal(err)
	}
	if allowed, err := profile.CheckModel("listed-model"); err != nil || !allowed {
		t.Fatal("relisting did not restore model", allowed, err)
	}
}
