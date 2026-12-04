package model

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

func TestSQLiteWriterQueuesReadModifyWriteTransactions(t *testing.T) {
	newTestDB(t)
	if err := DB.Exec("CREATE TABLE writer_counter (id INTEGER PRIMARY KEY, value INTEGER)").Error; err != nil {
		t.Fatal(err)
	}
	if err := DB.Exec("INSERT INTO writer_counter VALUES (1, 0)").Error; err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	errors := make(chan error, 50)
	for range 50 {
		wg.Go(func() {
			errors <- DB.Transaction(func(tx *gorm.DB) error {
				var value int64
				if err := tx.Raw("SELECT value FROM writer_counter WHERE id=1").Scan(&value).Error; err != nil {
					return err
				}
				return tx.Exec("UPDATE writer_counter SET value=? WHERE id=1", value+1).Error
			})
		})
	}
	wg.Wait()
	close(errors)
	for err := range errors {
		if err != nil {
			t.Fatal(err)
		}
	}
	var value int64
	if err := DB.Raw("SELECT value FROM writer_counter WHERE id=1").Scan(&value).Error; err != nil || value != 50 {
		t.Fatal(value, err)
	}
}

func TestSQLiteWriterWaitCancelsAndReleasesAfterPanic(t *testing.T) {
	newTestDB(t)
	tx := DB.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 25*time.Millisecond)
	defer cancel()
	blocked := DB.WithContext(ctx).Begin()
	if !errors.Is(blocked.Error, context.DeadlineExceeded) {
		t.Fatal("writer wait ignored cancellation", blocked.Error)
	}
	if err := tx.Rollback().Error; err != nil {
		t.Fatal(err)
	}
	func() {
		defer func() { _ = recover() }()
		_ = DB.Transaction(func(tx *gorm.DB) error { panic("rollback writer") })
	}()
	if err := DB.WithContext(t.Context()).Transaction(func(tx *gorm.DB) error {
		var value int
		return tx.Raw("SELECT 1").Scan(&value).Error
	}); err != nil {
		t.Fatal("writer slot leaked", err)
	}
}

func TestSQLiteReadSnapshotDoesNotWaitForWriter(t *testing.T) {
	newTestDB(t)
	if err := DB.Exec("CREATE TABLE snapshot_counter (value INTEGER)").Error; err != nil {
		t.Fatal(err)
	}
	if err := DB.Exec("INSERT INTO snapshot_counter VALUES (1)").Error; err != nil {
		t.Fatal(err)
	}
	writer := DB.Begin()
	if writer.Error != nil {
		t.Fatal(writer.Error)
	}
	defer writer.Rollback()
	if err := writer.Exec("UPDATE snapshot_counter SET value=2").Error; err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	if err := readSnapshot(DB.WithContext(ctx), func(tx *gorm.DB) error {
		var before, after int
		if err := tx.Raw("SELECT value FROM snapshot_counter").Scan(&before).Error; err != nil {
			return err
		}
		if before != 1 {
			t.Fatalf("read uncommitted value: %d", before)
		}
		if err := writer.Commit().Error; err != nil {
			return err
		}
		if err := tx.Raw("SELECT value FROM snapshot_counter").Scan(&after).Error; err != nil {
			return err
		}
		if after != before {
			t.Fatalf("snapshot changed after concurrent commit: %d -> %d", before, after)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var current int
	if err := DB.Raw("SELECT value FROM snapshot_counter").Scan(&current).Error; err != nil || current != 2 {
		t.Fatal(current, err)
	}
}
