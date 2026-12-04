package model

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

	"gorm.io/gorm"
)

func TestRequestJournalRecoversFinalOutcomeAfterRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "requests.db")
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = CloseDB() })
	if err := DB.Callback().Create().Before("gorm:create").Register("test:reject_log", func(tx *gorm.DB) {
		if tx.Statement.Table == "logs" {
			tx.AddError(errors.New("injected write failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	entry := &Log{RequestID: "journal-request", Status: 2, HTTPStatus: 429, AdmissionRejected: true, RequestObserved: true, ErrorCode: "account_concurrency_exceeded", AdmittedAt: time.Now().Unix(), CreatedAt: time.Now().Unix(), RoutingEvidence: `{"schema":"routing_trace_v1","attempts":[]}`}
	if err := PersistRequestObservation(entry, 2); err != nil {
		t.Fatal(err)
	}
	if err := CloseDB(); err != nil {
		t.Fatal(err)
	}
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	n, err := ReplayRequestObservations(t.Context(), 64)
	if err != nil || n != 1 {
		t.Fatal(n, err)
	}
	// A receipt lost after DB commit must not produce a second log on replay.
	if err := PersistRequestObservation(entry, 2); err != nil {
		t.Fatal(err)
	}
	var rows []Log
	if err := DB.Where("request_id = ?", entry.RequestID).Find(&rows).Error; err != nil || len(rows) != 1 {
		t.Fatal(rows, err)
	}
	if rows[0].HTTPStatus != 429 || rows[0].RoutingEvidence != entry.RoutingEvidence {
		t.Fatal("final outcome was lost", rows[0])
	}
	var audit EventAuditRequest
	if err := DB.First(&audit, "request_id = ?", entry.RequestID).Error; err != nil || audit.CompletedAt == 0 || audit.ExpectedDecisions != 2 {
		t.Fatal(audit, err)
	}
}
