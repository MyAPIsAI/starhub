package controller

import (
	"net/http"
	"strings"
	"testing"

	"starhub/model"
)

func TestIncidentUpdateRequiresRevisionAndRejectsStaleClients(t *testing.T) {
	newTestDB(t)
	incident := &model.ServiceIncident{Title: "Revision guarded"}
	if err := model.CreateIncident(incident); err != nil {
		t.Fatal(err)
	}
	request := testRequest{method: "PUT", target: "/api/incident/1", path: map[string]string{"id": "1"}, body: `{"status":"resolved","message":"Resolved"}`}
	expectStatus(t, call(AddIncidentUpdateHandler, request), 400)
	request.body = `{"status":"resolved","message":"Resolved","expected_revision":0}`
	expectStatus(t, call(AddIncidentUpdateHandler, request), 200)
	request.body = `{"status":"investigating","message":"Stale note","expected_revision":0}`
	expectStatus(t, call(AddIncidentUpdateHandler, request), 409)
}

func TestInformationalAnnouncementsDoNotCreateOutageState(t *testing.T) {
	newTestDB(t)
	created := call(CreateIncidentHandler, testRequest{method: "POST", target: "/api/incident", body: `{"title":"New model release","description":"Release announcement","severity":"info","component":"OpenAI"}`})
	expectStatus(t, created, 200)
	var announcement model.ServiceIncident
	decodeData(t, created, &announcement)
	if announcement.Status != "published" || announcement.Component != "" || announcement.Severity != "info" {
		t.Fatalf("release classified as an incident: %+v", announcement)
	}
	incident := &model.ServiceIncident{Title: "Misclassified release", Severity: "warning", Component: "OpenAI"}
	if err := model.CreateIncident(incident); err != nil {
		t.Fatal(err)
	}
	request := testRequest{method: "PUT", target: "/api/incident/2", path: map[string]string{"id": "2"}, body: `{"status":"published","severity":"info","message":"Corrected announcement classification","expected_revision":0,"public":true}`}
	expectStatus(t, call(AddIncidentUpdateHandler, request), 200)
	got, history, err := model.GetIncident(incident.ID)
	if err != nil || got.Severity != "info" || got.Status != "published" || got.Component != "" || got.Revision != 1 || len(history) != 1 || history[0].Severity != "info" {
		t.Fatalf("classification repair not persisted: %+v %+v %v", got, history, err)
	}
	expectStatus(t, call(AddIncidentUpdateHandler, request), 409)
	invalid := call(CreateIncidentHandler, testRequest{method: "POST", target: "/api/incident", body: `{"title":"Invalid","severity":"bogus"}`})
	expectStatus(t, invalid, 400)
}

func TestIncidentManagementSummaryAndHistoryFailures(t *testing.T) {
	newTestDB(t)
	incident := &model.ServiceIncident{Title: "Saved incident", Description: "Initial message"}
	if err := model.CreateIncident(incident); err != nil {
		t.Fatal(err)
	}
	if err := model.AddIncidentUpdate(&model.ServiceIncidentUpdate{IncidentID: incident.ID, Status: model.IncidentStatusMonitoring, Message: "Latest saved update", Public: true}); err != nil {
		t.Fatal(err)
	}
	rr := call(ListIncidentsHandler, testRequest{target: "/api/incident"})
	expectStatus(t, rr, http.StatusOK)
	if !strings.Contains(rr.Body.String(), "Latest saved update") || !strings.Contains(rr.Body.String(), "latest_update") {
		t.Fatal("list omitted latest saved update")
	}
	rr = call(PublicIncidentsHandler, testRequest{target: "/api/status/incidents"})
	expectStatus(t, rr, http.StatusOK)
	var public []model.IncidentSummary
	decodeData(t, rr, &public)
	if len(public) != 1 || public[0].LatestUpdate == nil || public[0].LatestUpdate.Message != "Latest saved update" {
		t.Fatal("public notice omitted saved update")
	}
	expectStatus(t, call(GetIncidentHandler, testRequest{target: "/api/incident/999999", path: map[string]string{"id": "999999"}}), http.StatusNotFound)
	if err := model.DB.Migrator().DropTable(&model.ServiceIncidentUpdate{}); err != nil {
		t.Fatal(err)
	}
	rr = call(GetIncidentHandler, testRequest{target: "/api/incident/1", path: map[string]string{"id": "1"}})
	expectError(t, rr, http.StatusInternalServerError, "incident history unavailable")
	rr = call(ListIncidentsHandler, testRequest{target: "/api/incident"})
	expectError(t, rr, http.StatusInternalServerError, "incident list unavailable")
}
