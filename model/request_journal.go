package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const requestJournalMaxBytes = 1 << 20

type requestJournalEntry struct {
	Schema      int   `json:"schema"`
	Log         Log   `json:"log"`
	Decisions   int64 `json:"decisions"`
	CompletedAt int64 `json:"completed_at"`
	// Routing evidence is omitted by Log's public JSON projection.
	RoutingEvidence string `json:"routing_evidence,omitempty"`
}

func sqliteRequestJournalDirectory(dsn string) string {
	path, query, _ := strings.Cut(strings.TrimPrefix(dsn, "file:"), "?")
	if path == "" || path == ":memory:" || strings.Contains(query, "mode=memory") {
		return ""
	}
	return path + ".request-events"
}

func requestJournalDirectory() string {
	if path := os.Getenv("STARHUB_REQUEST_JOURNAL_DIR"); path != "" {
		return path
	}
	if pool, ok := DB.ConnPool.(*sqliteWriterPool); ok {
		return pool.journalDirectory
	}
	return ""
}

// PersistRequestObservation atomically joins the log and completeness receipt.
// A synchronized file journal preserves final outcomes when the DB cannot write.
func PersistRequestObservation(entry *Log, decisions int64) error {
	if entry == nil || entry.RequestID == "" {
		return errors.New("missing request observation identity")
	}
	record := requestJournalEntry{Schema: 1, Log: *entry, Decisions: decisions, CompletedAt: time.Now().Unix(), RoutingEvidence: entry.RoutingEvidence}
	err := applyRequestObservation(context.Background(), record)
	if err == nil {
		return nil
	}
	if journalErr := journalRequestObservation(record); journalErr != nil {
		return errors.Join(err, journalErr)
	}
	return nil
}

func applyRequestObservation(ctx context.Context, record requestJournalEntry) error {
	entry := record.Log
	entry.ID, entry.RoutingEvidence = 0, record.RoutingEvidence
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := finalizeRequestLogTx(tx, &entry); err != nil {
			return err
		}
		audit := EventAuditRequest{RequestID: entry.RequestID, StartedAt: entry.AdmittedAt}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&audit).Error; err != nil {
			return err
		}
		return tx.Model(&EventAuditRequest{}).Where("request_id = ?", entry.RequestID).Updates(map[string]any{
			"completed_at": record.CompletedAt, "expected_decisions": record.Decisions, "expected_attempts": entry.UpstreamAttempts,
		}).Error
	})
}

func journalRequestObservation(record requestJournalEntry) error {
	dir := requestJournalDirectory()
	if dir == "" {
		return errors.New("request journal is not configured")
	}
	data, err := json.Marshal(record)
	if err != nil {
		return err
	}
	if len(data) > requestJournalMaxBytes {
		return errors.New("request journal entry exceeds size limit")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	directory, err := os.Open(dir)
	if err != nil {
		return err
	}
	files, readErr := directory.ReadDir(4097)
	_ = directory.Close()
	if readErr != nil && readErr != io.EOF {
		return readErr
	}
	if len(files) > 4096 {
		return errors.New("request journal capacity exceeded")
	}
	file, err := os.CreateTemp(dir, "pending-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(file.Name(), strings.TrimSuffix(file.Name(), ".tmp")+".json")
}

// ReplayRequestObservations is idempotent across process restarts and receipt loss.
func ReplayRequestObservations(ctx context.Context, limit int) (int, error) {
	dir := requestJournalDirectory()
	if dir == "" {
		return 0, nil
	}
	files, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	processed := 0
	var failures error
	for _, file := range files {
		if processed >= limit || ctx.Err() != nil {
			break
		}
		if file.IsDir() || !strings.HasSuffix(file.Name(), ".json") {
			continue
		}
		path := filepath.Join(dir, file.Name())
		info, err := file.Info()
		if err != nil || info.Size() > requestJournalMaxBytes {
			failures = errors.Join(failures, errors.New("invalid request journal file"))
			continue
		}
		data, err := os.ReadFile(path)
		var record requestJournalEntry
		if err == nil {
			err = json.Unmarshal(data, &record)
		}
		if err == nil && (record.Schema != 1 || record.Log.RequestID == "" || record.CompletedAt <= 0 || record.Decisions < 0) {
			err = errors.New("invalid request journal entry")
		}
		if err == nil {
			err = applyRequestObservation(ctx, record)
		}
		if err == nil {
			err = os.Remove(path)
		}
		if err != nil {
			failures = errors.Join(failures, fmt.Errorf("request journal replay failed: %w", err))
			continue
		}
		processed++
	}
	return processed, errors.Join(failures, ctx.Err())
}
