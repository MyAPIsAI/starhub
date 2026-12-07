package controller

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/model"
)

func TestModelEnrichmentDiscoveryEvidenceSurvivesChannelSave(t *testing.T) {
	newTestDB(t)
	body := `{"name":"observations","type":1,"key":"fixture-key","base_url":"https://relay.invalid","models":"custom","model_observations":{"custom":{"name":"Observed","input_modalities":["text","image","unsafe"],"output_modalities":["text"],"context_window":10000,"max_output_tokens":1000},"unselected":{"output_modalities":["video"]}},"group":"default","status":1}`
	response := call(CreateChannel, testRequest{method: "POST", target: "/api/channel", body: body, role: common.RoleAdmin, userID: 1})
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	var created struct {
		ID           int64                                    `json:"id"`
		Observations map[string]model.ChannelModelObservation `json:"model_observations"`
	}
	decodeData(t, response, &created)
	if len(created.Observations) != 1 || len(created.Observations["custom"].InputModalities) != 2 || created.Observations["custom"].ContextWindow != 10000 {
		t.Fatal("discovery evidence lost or unselected data retained", created)
	}
	claim, err := model.ClaimModelEnrichment(t.Context(), time.Now().Unix())
	if err != nil || claim == nil {
		t.Fatal(err)
	}
	if err := model.FinishModelEnrichment(t.Context(), claim, nil, "official_model_unmatched", false, time.Now().Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	meta, _, _ := model.GetModelMeta("custom")
	if meta.ModelType != "text" || meta.Tags != "" || meta.OfficialReference != "" {
		t.Fatal("discovery affected official identity or routing")
	}
	response = call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: strings.Replace(`{"id":ID,"name":"Renamed"}`, "ID", jsonNumber(created.ID), 1), role: common.RoleAdmin, userID: 1})
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	saved, err := model.GetChannelByID(created.ID)
	if err != nil || len(saved.ModelObservations) != 1 {
		t.Fatal("legacy channel update cleared observations", err)
	}
}

func jsonNumber(value int64) string { raw, _ := json.Marshal(value); return string(raw) }

func TestModelEnrichmentHistoryAccessScopeAndCursor(t *testing.T) {
	newTestDB(t)
	mustChannel(t, "history", "glm-5.2", "fixture-key", common.ChannelStatusEnabled)
	if err := model.ConfigureModelEnrichment(t.Context(), "glm-5.2", 1, "zai", "glm-5.2", "global", "glm-5.2", true); err != nil {
		t.Fatal(err)
	}
	request := func(role int, target string) string {
		rr := call(GetModelEnrichmentHistory, testRequest{method: "GET", target: target, role: role, userID: 1})
		if rr.Code != 200 {
			t.Fatal(rr.Code, rr.Body.String())
		}
		return rr.Body.String()
	}
	if rr := call(GetModelEnrichmentHistory, testRequest{method: "GET", target: "/api/plaza/meta/enrichment/history?model=glm-5.2", role: common.RoleUser, userID: 1}); rr.Code != 403 {
		t.Fatal("non-admin read metadata history")
	}
	result := request(common.RoleAdmin, "/api/plaza/meta/enrichment/history?model=glm-5.2")
	if !strings.Contains(result, `"configuration"`) || strings.Contains(result, "fixture-key") {
		t.Fatal("missing or unsafe history", result)
	}
	other := request(common.RoleAdmin, "/api/plaza/meta/enrichment/history?model=other")
	if !strings.Contains(other, `"data":[]`) {
		t.Fatal("history crossed model scope", other)
	}
	if rr := call(GetModelEnrichmentHistory, testRequest{method: "GET", target: "/api/plaza/meta/enrichment/history?model=glm-5.2&before=invalid", role: common.RoleAdmin, userID: 1}); rr.Code != 400 {
		t.Fatal("invalid cursor accepted")
	}
}
