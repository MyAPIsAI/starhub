package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/common"
	"starhub/model"
	"starhub/service"
)

func TestModelEnrichmentConfigurationAccessAndRevision(t *testing.T) {
	newTestDB(t)
	mustChannel(t, "enrichment", "glm-5.2", "fixture-key", common.ChannelStatusEnabled)
	body := `{"model":"glm-5.2","expected_revision":1,"expected_catalog_revision":1,"provider":"zai","official_model":"glm-5.2","region":"global","version":"glm-5.2","locked":true}`
	request := func(role int, input string) *httptest.ResponseRecorder {
		return call(ConfigureModelEnrichment, testRequest{method: "PUT", target: "/api/plaza/meta/enrichment", body: input, role: role, userID: 1})
	}
	if rr := request(common.RoleUser, body); rr.Code != 403 {
		t.Fatal("non-admin configured enrichment")
	}
	for _, invalid := range []string{strings.Replace(body, `"zai"`, `"untrusted"`, 1), strings.Replace(body, `"global"`, `"cn"`, 1), strings.Replace(body, `"expected_revision":1`, `"expected_revision":null`, 1), strings.Replace(body, `"expected_catalog_revision":1`, `"expected_catalog_revision":null`, 1)} {
		if rr := request(common.RoleAdmin, invalid); rr.Code != 400 {
			t.Fatalf("invalid binding accepted: %d", rr.Code)
		}
	}
	if rr := request(common.RoleAdmin, body); rr.Code != 200 {
		t.Fatal(rr.Code, rr.Body.String())
	}
	if rr := request(common.RoleRoot, body); rr.Code != 409 {
		t.Fatal("stale binding update accepted", rr.Code)
	}
	var state model.ModelEnrichment
	model.DB.First(&state, "model = ?", "glm-5.2")
	if !state.Locked || state.Revision != 2 {
		t.Fatal("binding was not locked")
	}
	if err := validateModelMeta(&model.ModelMeta{Model: "fixture", ModelType: "invented"}); err == nil {
		t.Fatal("invalid display type accepted")
	}
}

func TestModelDiscoveryRetainsMetadataWithoutPublishingIt(t *testing.T) {
	newTestDB(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"data":[{"id":"fixture","name":"Display name","input_modalities":["text","image","text","untrusted"],"output_modalities":["text"],"context_window":1000000,"max_output_tokens":8192}]}`)
	}))
	defer upstream.Close()
	input := map[string]any{"type": 1, "base_url": upstream.URL, "key": "fixture-secret", "include_metadata": true}
	raw, _ := json.Marshal(input)
	var catalog []service.ChannelModelInfo
	decodeData(t, call(FetchChannelModels, testRequest{method: "POST", target: "/api/channel/fetch_models", body: string(raw), role: common.RoleAdmin, userID: 1}), &catalog)
	if len(catalog) != 1 || catalog[0].Name != "Display name" || len(catalog[0].InputModalities) != 2 || catalog[0].ContextWindow != 1000000 || catalog[0].MaxOutputTokens != 8192 {
		t.Fatalf("model metadata was discarded: %+v", catalog)
	}
	var count int64
	model.DB.Model(&model.ModelMeta{}).Count(&count)
	if count != 0 {
		t.Fatal("discovery wrote standard model metadata")
	}
	input["include_metadata"] = false
	raw, _ = json.Marshal(input)
	var ids []string
	decodeData(t, call(FetchChannelModels, testRequest{method: "POST", target: "/api/channel/fetch_models", body: string(raw), role: common.RoleAdmin, userID: 1}), &ids)
	if len(ids) != 1 || ids[0] != "fixture" {
		t.Fatal("legacy discovery contract changed")
	}
}

func TestLegacyMetadataEditRetainsDisplayType(t *testing.T) {
	newTestDB(t)
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: "legacy-editor", ModelType: "text"}); err != nil {
		t.Fatal(err)
	}
	request := func(body string) *httptest.ResponseRecorder {
		return call(UpsertModelMeta, testRequest{method: "PUT", target: "/api/plaza/meta", body: body, role: common.RoleAdmin, userID: 1})
	}
	if rr := request(`{"model":"legacy-editor","description":"Legacy edit"}`); rr.Code != 200 {
		t.Fatal(rr.Body.String())
	}
	meta, _, _ := model.GetModelMeta("legacy-editor")
	if meta.ModelType != "text" {
		t.Fatal("legacy edit cleared new display metadata")
	}
	if rr := request(`{"model":"legacy-editor","model_type":""}`); rr.Code != 200 {
		t.Fatal(rr.Body.String())
	}
	meta, _, _ = model.GetModelMeta("legacy-editor")
	if meta.ModelType != "" {
		t.Fatal("explicit type clear ignored")
	}
}
