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
	if health.Waiting != 0 || health.Peak != 1 || health.Rejected != 1 || health.Cancelled != 1 || health.Limit != 1 {
		t.Fatalf("unexpected health %+v", health)
	}
	if DatabaseErrorKind(blocked.Error) != "capacity" {
		t.Fatal("capacity rejection misclassified")
	}
}
