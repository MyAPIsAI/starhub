package main

import (
	"encoding/json"
	"testing"
	"time"

	"starhub/model"
	"starhub/service"
)

func TestChannelModelEnrichmentThroughAdministrativeRoutes(t *testing.T) {
	env := setupRelayApp(t)
	for _, provider := range []string{"zai", "deepseek", "kimi"} {
		var records []model.OfficialModelData
		for _, r := range service.BundledOfficialModels() {
			if r.Provider == provider {
				records = append(records, r)
			}
		}
		raw, _ := json.Marshal(records)
		if err := model.DB.Create(&model.OfficialCatalogCache{Provider: provider, Snapshot: string(raw), FetchedAt: time.Now().Unix()}).Error; err != nil {
			t.Fatal(err)
		}
	}
	before, err := model.OptionVersion()
	if err != nil {
		t.Fatal(err)
	}
	response := doRequest(env.base, "POST", "/api/channel", env.session, map[string]any{"name": "enrichment-e2e", "type": 1, "key": "fixture-only-key", "base_url": "https://fixture.invalid", "models": "glm-5.2,glm-5.3,kimi-k3,deepseek-v4.1-flash-1017", "group": "default", "status": 1})
	if response.Status != 200 {
		t.Fatal(response.Status, response.Body)
	}
	for _, record := range service.BundledOfficialModels() {
		name := record.ID
		if name == "deepseek-flash" {
			name = "deepseek-v4.1-flash-1017"
		}
		catalog, err := model.ReadModelMetadataCatalog(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		response := doRequest(env.base, "PUT", "/api/plaza/meta/enrichment", env.session, map[string]any{"model": name, "expected_revision": 1, "expected_catalog_revision": catalog.Revision, "provider": record.Provider, "official_model": record.ID, "version": record.Version, "region": record.Region, "locked": false})
		if response.Status != 200 {
			t.Fatal(response.Status, response.Body)
		}
	}
	if err := service.RunModelEnrichmentOnce(t.Context(), time.Hour); err != nil {
		t.Fatal(err)
	}
	response = doRequest(env.base, "GET", "/api/plaza/meta/configuration", env.session, nil)
	var body struct {
		Data model.ModelMetadataCatalog `json:"data"`
	}
	if response.Status != 200 || json.Unmarshal([]byte(response.Body), &body) != nil || len(body.Data.Models) != 4 {
		t.Fatal(response.Status, response.Body)
	}
	for _, m := range body.Data.Models {
		if m.ModelType != "text" || m.Tags != "" || m.OfficialInputPerM == nil || m.OfficialReference == "" || m.Enrichment == nil || m.Enrichment.PriceStatus != "complete" {
			t.Fatalf("missing posted enrichment: %+v", m)
		}
	}
	meta := body.Data.Models[0]
	state := meta.Enrichment
	input := map[string]any{"model": meta.Model, "expected_revision": state.Revision, "expected_catalog_revision": body.Data.Revision, "provider": state.Provider, "official_model": state.OfficialModel, "version": state.Version, "region": state.Region, "locked": true}
	if response := doRequest(env.base, "PUT", "/api/plaza/meta/enrichment", "", input); response.Status != 401 {
		t.Fatal("anonymous enrichment configuration admitted")
	}
	if response := doRequest(env.base, "PUT", "/api/plaza/meta/enrichment", env.session, input); response.Status != 200 {
		t.Fatal(response.Status, response.Body)
	}
	if response := doRequest(env.base, "PUT", "/api/plaza/meta/enrichment", env.session, input); response.Status != 409 {
		t.Fatal("stale configuration accepted")
	}
	if after, err := model.OptionVersion(); err != nil || after != before {
		t.Fatal("reference enrichment changed billing configuration")
	}
}
