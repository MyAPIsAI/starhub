package model

import (
	"errors"
	"testing"
	"time"
)

func TestIncidentRevisionPreventsStaleStatusAndHistoryWrites(t *testing.T) {
	newTestDB(t)
	incident := &ServiceIncident{Title: "Concurrent incident"}
	if err := CreateIncident(incident); err != nil {
		t.Fatal(err)
	}
	if err := AddIncidentUpdateIfRevision(&ServiceIncidentUpdate{IncidentID: incident.ID, Status: IncidentStatusResolved, Message: "Resolved by another operator"}, 0); err != nil {
		t.Fatal(err)
	}
	err := AddIncidentUpdateIfRevision(&ServiceIncidentUpdate{IncidentID: incident.ID, Status: IncidentStatusInvestigating, Message: "Stale note"}, 0)
	if !errors.Is(err, ErrIncidentConflict) {
		t.Fatalf("stale update accepted: %v", err)
	}
	got, history, err := GetIncident(incident.ID)
	if err != nil || got.Revision != 1 || got.Status != IncidentStatusResolved || got.ResolvedAt == nil || len(history) != 1 {
		t.Fatalf("stale write changed incident: %+v %+v %v", got, history, err)
	}
}

func TestCreateAndGetIncident(t *testing.T) {
	newTestDB(t)
	incident := &ServiceIncident{
		Title:     "Chat API degraded",
		Severity:  IncidentSeverityWarning,
		Status:    IncidentStatusInvestigating,
		Component: "chat",
	}
	if err := CreateIncident(incident); err != nil {
		t.Fatalf("CreateIncident failed: %v", err)
	}
	if incident.ID == 0 {
		t.Fatal("incident ID should be set")
	}

	got, updates, err := GetIncident(incident.ID)
	if err != nil {
		t.Fatalf("GetIncident failed: %v", err)
	}
	if got.Title != "Chat API degraded" {
		t.Fatalf("title = %s", got.Title)
	}
	if len(updates) != 0 {
		t.Fatalf("expected 0 updates, got %d", len(updates))
	}
}

func TestAddIncidentUpdate(t *testing.T) {
	newTestDB(t)
	incident := &ServiceIncident{Title: "Test incident", Severity: IncidentSeverityCritical}
	CreateIncident(incident)

	update := &ServiceIncidentUpdate{
		IncidentID: incident.ID,
		Status:     IncidentStatusIdentified,
		Message:    "Root cause identified",
	}
	if err := AddIncidentUpdate(update); err != nil {
		t.Fatalf("AddIncidentUpdate failed: %v", err)
	}

	_, updates, _ := GetIncident(incident.ID)
	if len(updates) != 1 || updates[0].Message != "Root cause identified" {
		t.Fatalf("unexpected updates: %+v", updates)
	}

	// Verify incident status was updated.
	incident2, _, _ := GetIncident(incident.ID)
	if incident2.Status != IncidentStatusIdentified {
		t.Fatalf("incident status should be identified, got %s", incident2.Status)
	}
}

func TestResolveIncidentSetsResolvedAt(t *testing.T) {
	newTestDB(t)
	incident := &ServiceIncident{Title: "Resolved test"}
	CreateIncident(incident)

	AddIncidentUpdate(&ServiceIncidentUpdate{
		IncidentID: incident.ID,
		Status:     IncidentStatusResolved,
		Message:    "Fixed",
	})

	got, _, _ := GetIncident(incident.ID)
	if got.Status != IncidentStatusResolved {
		t.Fatalf("expected resolved, got %s", got.Status)
	}
	if got.ResolvedAt == nil || *got.ResolvedAt == 0 {
		t.Fatal("ResolvedAt should be set")
	}
}

func TestListPublicIncidents(t *testing.T) {
	newTestDB(t)
	// Active incident
	CreateIncident(&ServiceIncident{Title: "Active", Severity: IncidentSeverityWarning, Status: IncidentStatusInvestigating})
	// Resolved recently
	inc2 := &ServiceIncident{Title: "Recent resolved", Severity: IncidentSeverityInfo, Status: IncidentStatusResolved}
	CreateIncident(inc2)
	now := time.Now().Unix()
	DB.Model(&ServiceIncident{}).Where("id = ?", inc2.ID).Update("resolved_at", now)

	// Old resolved (should not appear)
	inc3 := &ServiceIncident{Title: "Old resolved", Severity: IncidentSeverityInfo, Status: IncidentStatusResolved}
	CreateIncident(inc3)
	DB.Model(&ServiceIncident{}).Where("id = ?", inc3.ID).Update("resolved_at", now-8*24*3600)

	list, err := ListPublicIncidents()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("expected 2 public incidents (active + recent resolved), got %d", len(list))
	}
}

func TestCreateIncidentValidation(t *testing.T) {
	newTestDB(t)
	if err := CreateIncident(&ServiceIncident{Title: ""}); err == nil {
		t.Fatal("empty title should be rejected")
	}
}

func TestGetIncidentNotFound(t *testing.T) {
	newTestDB(t)
	_, _, err := GetIncident(9999)
	if err != ErrIncidentNotFound {
		t.Fatalf("expected ErrIncidentNotFound, got %v", err)
	}
}

func TestIncidentReopenAndResolvedNotesKeepAccurateResolutionTime(t *testing.T) {
	newTestDB(t)
	incident := &ServiceIncident{Title: "Recovery lifecycle"}
	if err := CreateIncident(incident); err != nil {
		t.Fatal(err)
	}
	if err := AddIncidentUpdate(&ServiceIncidentUpdate{IncidentID: incident.ID, Status: IncidentStatusResolved, Message: "Recovered"}); err != nil {
		t.Fatal(err)
	}
	oldResolution := time.Now().Add(-time.Hour).Unix()
	if err := DB.Model(incident).Update("resolved_at", oldResolution).Error; err != nil {
		t.Fatal(err)
	}
	if err := AddIncidentUpdate(&ServiceIncidentUpdate{IncidentID: incident.ID, Status: IncidentStatusResolved, Message: "Additional context"}); err != nil {
		t.Fatal(err)
	}
	got, _, err := GetIncident(incident.ID)
	if err != nil || got.ResolvedAt == nil || *got.ResolvedAt != oldResolution {
		t.Fatalf("a note changed the recovery time: %+v %v", got, err)
	}
	if err := AddIncidentUpdate(&ServiceIncidentUpdate{IncidentID: incident.ID, Status: IncidentStatusInvestigating, Message: "Reopened"}); err != nil {
		t.Fatal(err)
	}
	got, _, err = GetIncident(incident.ID)
	if err != nil || got.ResolvedAt != nil || got.Status != IncidentStatusInvestigating {
		t.Fatalf("reopened event retained a resolution: %+v %v", got, err)
	}
}

func TestIncidentSummariesSelectLatestUpdatePerIncident(t *testing.T) {
	newTestDB(t)
	first, second := &ServiceIncident{Title: "First"}, &ServiceIncident{Title: "Second"}
	for _, incident := range []*ServiceIncident{first, second} {
		if err := CreateIncident(incident); err != nil {
			t.Fatal(err)
		}
	}
	for _, message := range []string{"Original observation", "Latest observation"} {
		if err := AddIncidentUpdate(&ServiceIncidentUpdate{IncidentID: first.ID, Status: IncidentStatusMonitoring, Message: message}); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := ListIncidentSummaries(20)
	if err != nil || len(rows) != 2 || rows[0].ID != second.ID || rows[0].LatestUpdate != nil || rows[1].LatestUpdate == nil || rows[1].LatestUpdate.Message != "Latest observation" {
		t.Fatalf("incorrect summaries: %+v %v", rows, err)
	}
}

func TestPublicIncidentSummariesNeverPublishLegacyOrInternalMessages(t *testing.T) {
	newTestDB(t)
	incident := &ServiceIncident{Title: "Public incident", Description: "Reviewed original notice",
		Titles: LocalizedText{"en": " English title "}, Descriptions: LocalizedText{"ar": "Arabic description"}}
	if err := CreateIncident(incident); err != nil {
		t.Fatal(err)
	}
	add := func(message string, messages LocalizedText, public bool) {
		t.Helper()
		if err := AddIncidentUpdate(&ServiceIncidentUpdate{IncidentID: incident.ID, Status: IncidentStatusMonitoring, Message: message, Messages: messages, Public: public}); err != nil {
			t.Fatal(err)
		}
	}
	add("Legacy private diagnostic", nil, false)
	rows, err := ListPublicIncidentSummaries()
	if err != nil || len(rows) != 1 || rows[0].LatestUpdate != nil {
		t.Fatalf("legacy message became public: %+v %v", rows, err)
	}
	if rows[0].Titles["en"] != "English title" || rows[0].Descriptions["ar"] != "Arabic description" {
		t.Fatalf("public translations were not normalized and saved: %+v", rows[0])
	}
	add("Explicitly reviewed public message", LocalizedText{"ko": "Translated public update"}, true)
	add("Later confidential diagnostic", nil, false)
	rows, err = ListPublicIncidentSummaries()
	if err != nil || rows[0].LatestUpdate == nil || rows[0].LatestUpdate.Message != "Explicitly reviewed public message" || !rows[0].LatestUpdate.Public || rows[0].LatestUpdate.Messages["ko"] != "Translated public update" {
		t.Fatalf("wrong public message: %+v %v", rows, err)
	}
	admin, err := ListIncidentSummaries(20)
	if err != nil || admin[0].LatestUpdate.Message != "Later confidential diagnostic" {
		t.Fatalf("internal history lost: %+v %v", admin, err)
	}
}

func TestIncidentRejectsUnknownStatusWithoutHistoryWrite(t *testing.T) {
	newTestDB(t)
	incident := &ServiceIncident{Title: "Validated state", Severity: IncidentSeverityWarning}
	if err := CreateIncident(incident); err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{"", "unknown", "Resolved"} {
		if err := AddIncidentUpdate(&ServiceIncidentUpdate{IncidentID: incident.ID, Status: status}); err == nil {
			t.Fatalf("accepted invalid status %q", status)
		}
	}
	got, updates, err := GetIncident(incident.ID)
	if err != nil || len(updates) != 0 || got.Status != IncidentStatusInvestigating {
		t.Fatalf("rejected status modified event: %+v %+v %v", got, updates, err)
	}
}
