package controller

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/model"
)

func TestPlazaLegacyChatTypeMatchesFacetAndFilter(t *testing.T) {
	newTestDB(t)
	if err := model.InsertChannel(&model.Channel{Name: "Legacy chat", Type: 1, Models: "legacy-chat,explicit-image", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	for _, meta := range []model.ModelMeta{{Model: "legacy-chat", Tags: "reasoning"}, {Model: "explicit-image", ModelType: "image"}, {Model: "unserved-unknown"}} {
		if err := model.UpsertModelMeta(&meta); err != nil {
			t.Fatal(err)
		}
	}
	w := httptest.NewRecorder()
	PlazaListModels(w, httptest.NewRequest("GET", "/api/plaza/models?call_types=text", nil))
	var page struct {
		Items []plazaRow
		Total int
	}
	decodeData(t, w, &page)
	if page.Total != 1 || len(page.Items) != 1 || page.Items[0].ID != "legacy-chat" || page.Items[0].ModelType != "text" || !containsString(page.Items[0].Tags, "text") {
		t.Fatalf("legacy chat missing from text filter: %s", w.Body.String())
	}
	w = httptest.NewRecorder()
	PlazaFilters(w, httptest.NewRequest("GET", "/api/plaza/filters", nil))
	var facets struct {
		CallTypes []struct {
			Value string
			Count int
		} `json:"call_types"`
		Tags []struct {
			Value string
			Count int
		} `json:"tags"`
	}
	decodeData(t, w, &facets)
	counts := map[string]int{}
	for _, value := range facets.CallTypes {
		counts[value.Value] = value.Count
	}
	if counts["text"] != 1 || counts["image"] != 1 || counts["unknown"] != 1 {
		t.Fatalf("facet disagrees with filter: %s", w.Body.String())
	}
	for _, tag := range facets.Tags {
		if tag.Value == "text" && tag.Count != page.Total {
			t.Fatalf("text purpose count disagrees with visible cards: %s", w.Body.String())
		}
	}
	w = httptest.NewRecorder()
	PlazaListModels(w, httptest.NewRequest("GET", "/api/plaza/models?tags=text", nil))
	var purpose struct {
		Items []plazaRow
		Total int
	}
	decodeData(t, w, &purpose)
	if purpose.Total != page.Total || len(purpose.Items) != 1 || purpose.Items[0].ID != "legacy-chat" {
		t.Fatalf("purpose filter disagrees with model type: %s", w.Body.String())
	}
}

func TestVideoPricingEligibilityMatchesLegacyVideoCatalog(t *testing.T) {
	newTestDB(t)
	for _, name := range []string{"doubao-seedance-2.0", "doubao-seedance-2.5", "sora-2"} {
		if err := model.UpsertModelMeta(&model.ModelMeta{Model: name}); err != nil {
			t.Fatal(err)
		}
		if err := model.InsertChannel(&model.Channel{Name: name, Type: 1, Models: name, Group: "default", Status: 1}); err != nil {
			t.Fatal(err)
		}
		state, err := model.ReadVideoPolicy(context.Background(), name)
		if err != nil || !state.Eligible {
			t.Fatalf("known video %s cannot be priced: %+v %v", name, state, err)
		}
		if _, err := model.SaveVideoPolicy(context.Background(), name, videoPolicyFixture("per_request"), state.Version, 1, false); err != nil {
			t.Fatalf("known video %s cannot publish a valid contract: %v", name, err)
		}
	}
	// Explicit non-video metadata remains authoritative even for a known name.
	if err := model.DB.Model(&model.ModelMeta{}).Where("model = ?", "sora-2").UpdateColumn("model_type", "text").Error; err != nil {
		t.Fatal(err)
	}
	state, err := model.ReadVideoPolicy(context.Background(), "sora-2")
	if err != nil || state.Eligible {
		t.Fatalf("explicit text type overridden: %+v %v", state, err)
	}
	if _, err := model.SaveVideoPolicy(context.Background(), "sora-2", videoPolicyFixture("per_request"), state.Version, 1, false); err == nil || !strings.Contains(err.Error(), "mark the standard model as video") {
		t.Fatalf("non-video pricing accepted: %v", err)
	}
}
