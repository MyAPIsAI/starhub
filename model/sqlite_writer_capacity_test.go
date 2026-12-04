package model

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestSQLiteWriterBoundsWaitingPopulationWithoutLeakingSlots(t *testing.T) {
	t.Setenv("STARHUB_SQLITE_WRITER_MAX_WAITERS", "1")
	newTestDB(t)
	tx := DB.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer tx.Rollback()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		next := DB.WithContext(ctx).Begin()
		if next.Error == nil {
			_ = next.Rollback()
		}
		done <- next.Error
	}()
	deadline := time.Now().Add(time.Second)
	for SQLiteWriterStatus().Waiting != 1 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if SQLiteWriterStatus().Waiting != 1 {
		t.Fatal("writer did not queue")
	}
	blocked := DB.WithContext(t.Context()).Begin()
	if !errors.Is(blocked.Error, ErrSQLiteWriterOverloaded) {
		t.Fatal("waiting cap ignored", blocked.Error)
	}
	entry := &Log{RequestID: "writer-capacity-receipt", Status: 2, HTTPStatus: 429, RequestObserved: true, AdmissionRejected: true, ErrorCode: "account_concurrency_exceeded", CreatedAt: time.Now().Unix()}
	if err := PersistRequestObservation(entry, 0); err != nil {
		t.Fatal("overloaded final observation was not journaled", err)
	}
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if err := tx.Rollback().Error; err != nil {
		t.Fatal(err)
	}
	next := DB.Begin()
	if next.Error != nil {
		t.Fatal("writer slot leaked", next.Error)
	}
	_ = next.Rollback()
	health := SQLiteWriterStatus()
	if health.Waiting != 0 || health.Peak != 1 || health.Rejected != 2 || health.Cancelled != 1 || health.Limit != 1 {
		t.Fatalf("unexpected health %+v", health)
	}
	if DatabaseErrorKind(blocked.Error) != "capacity" {
		t.Fatal("capacity rejection misclassified")
	}
	if n, err := ReplayRequestObservations(t.Context(), 64); err != nil || n != 1 {
		t.Fatal("overload receipt did not recover", n, err)
	}
	var stored Log
	if err := DB.Where("request_id=?", entry.RequestID).First(&stored).Error; err != nil || stored.HTTPStatus != 429 || !stored.AdmissionRejected {
		t.Fatal("overload changed final request evidence", stored, err)
	}
}
