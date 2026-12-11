package model

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

const settlementJournalLimit = 4096

type settlementJournalRecord struct {
	Schema int             `json:"schema"`
	Intent QuotaSettlement `json:"intent"`
}

func settlementJournalDirectory() string {
	if path := os.Getenv("STARHUB_SETTLEMENT_JOURNAL_DIR"); path != "" {
		return path
	}
	if path := requestJournalDirectory(); path != "" {
		return path + ".settlements"
	}
	return ""
}

func settlementJournalFiles() (string, []os.DirEntry, error) {
	dir := settlementJournalDirectory()
	if dir == "" {
		return "", nil, errors.New("settlement recovery storage is not configured")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", nil, err
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return "", nil, err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 || runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0 {
		return "", nil, errors.New("settlement recovery directory must be private")
	}
	f, err := os.Open(dir)
	if err != nil {
		return "", nil, err
	}
	defer f.Close()
	files, err := f.ReadDir(settlementJournalLimit + 1)
	if err != nil && !errors.Is(err, io.EOF) {
		return "", nil, err
	}
	return dir, files, nil
}

func syncSettlementDirectory(dir string) error {
	// Windows does not support fsync on an ordinary directory handle.
	if runtime.GOOS == "windows" {
		return nil
	}
	f, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer f.Close()
	return f.Sync()
}

// CheckSettlementRecoveryStorage fails before a paid send when no fallback can
// accept another bill. A later storage failure still enters manual review.
func CheckSettlementRecoveryStorage() error {
	dir, files, err := settlementJournalFiles()
	if err != nil {
		return err
	}
	if len(files) >= settlementJournalLimit {
		return errors.New("settlement recovery storage capacity exceeded")
	}
	f, err := os.CreateTemp(dir, "probe-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = f.Sync()
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return syncSettlementDirectory(dir)
}

// JournalQuotaSettlement preserves the original metering and price evidence,
// independently of the unavailable database transaction.
func JournalQuotaSettlement(userID, tokenID int64, unlimited bool, delta, actual int64, entry *Log) error {
	intent, err := prepareQuotaSettlement(userID, tokenID, unlimited, delta, actual, entry)
	if err != nil {
		return err
	}
	if intent.ReservationID == "" {
		return ErrQuotaReservation
	}
	dir, files, err := settlementJournalFiles()
	if err != nil {
		return err
	}
	if len(files) >= settlementJournalLimit {
		return errors.New("settlement recovery storage capacity exceeded")
	}
	raw, err := json.Marshal(settlementJournalRecord{Schema: 1, Intent: *intent})
	if err != nil {
		return err
	}
	if len(raw) > requestJournalMaxBytes {
		return errors.New("settlement recovery bill exceeds size limit")
	}
	f, err := os.CreateTemp(dir, "bill-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(raw); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	// Every publication has a unique name: concurrent writers never overwrite
	// a different frozen bill. Replay compares facts under the user write lock.
	if err := os.Rename(f.Name(), strings.TrimSuffix(f.Name(), ".tmp")+".json"); err != nil {
		return err
	}
	return syncSettlementDirectory(dir)
}

func sameQuotaSettlement(a, b *QuotaSettlement) bool {
	if a.ReservationID != b.ReservationID || a.UserID != b.UserID || a.TokenID != b.TokenID || a.TokenUnlimited != b.TokenUnlimited || a.Delta != b.Delta || a.Actual != b.Actual {
		return false
	}
	var x, y Log
	if json.Unmarshal([]byte(a.Payload), &x) != nil || json.Unmarshal([]byte(b.Payload), &y) != nil {
		return false
	}
	x.CreatedAt, y.CreatedAt = 0, 0
	x.ID, y.ID = 0, 0
	xraw, _ := json.Marshal(x)
	yraw, _ := json.Marshal(y)
	return bytes.Equal(xraw, yraw)
}

func readSettlementJournal(dir string, file os.DirEntry) (*QuotaSettlement, error) {
	if file.IsDir() || file.Type()&os.ModeSymlink != 0 {
		return nil, errors.New("invalid settlement recovery file")
	}
	info, err := file.Info()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > requestJournalMaxBytes || runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("invalid settlement recovery file")
	}
	raw, err := os.ReadFile(filepath.Join(dir, file.Name()))
	if err != nil {
		return nil, err
	}
	var record settlementJournalRecord
	if json.Unmarshal(raw, &record) != nil || record.Schema != 1 || record.Intent.ID != 0 || record.Intent.CompletedAt != 0 || record.Intent.ReservationID == "" {
		return nil, errors.New("invalid settlement recovery bill")
	}
	var entry Log
	if err := json.Unmarshal([]byte(record.Intent.Payload), &entry); err != nil {
		return nil, err
	}
	checked, err := prepareQuotaSettlement(record.Intent.UserID, record.Intent.TokenID, record.Intent.TokenUnlimited, record.Intent.Delta, record.Intent.Actual, &entry)
	if err != nil || !sameQuotaSettlement(&record.Intent, checked) {
		return nil, ErrQuotaReservation
	}
	return &record.Intent, nil
}

// ReplayQuotaSettlements leaves corrupt or conflicting records for review.
// Deletion happens only after the money transaction has committed.
func ReplayQuotaSettlements(ctx context.Context, limit int) (int, error) {
	dir, files, err := settlementJournalFiles()
	if err != nil {
		return 0, err
	}
	processed := 0
	var failures error
	for _, file := range files {
		if processed >= limit || ctx.Err() != nil {
			break
		}
		if !strings.HasSuffix(file.Name(), ".json") {
			continue
		}
		intent, err := readSettlementJournal(dir, file)
		if err == nil {
			intent, err = recordPreparedQuotaSettlement(intent, true)
		}
		if err == nil {
			_, _, err = ApplyQuotaSettlementContext(ctx, intent.ID)
		}
		if err == nil {
			err = os.Remove(filepath.Join(dir, file.Name()))
		}
		if err != nil {
			failures = errors.Join(failures, fmt.Errorf("settlement recovery record %s requires review: %w", file.Name(), err))
			continue
		}
		processed++
	}
	return processed, errors.Join(failures, ctx.Err())
}

// HasSettlementRecoveryBill fails closed when a pending record cannot be read.
func HasSettlementRecoveryBill(id string) (bool, error) {
	dir, files, err := settlementJournalFiles()
	if err != nil {
		return false, err
	}
	if len(files) >= settlementJournalLimit {
		return false, errors.New("settlement recovery directory must be drained before manual release")
	}
	for _, file := range files {
		if !strings.HasSuffix(file.Name(), ".json") {
			continue
		}
		intent, err := readSettlementJournal(dir, file)
		if err != nil {
			return false, err
		}
		if intent.ReservationID == id {
			return true, nil
		}
	}
	return false, nil
}

// QuotaExecutionReviewAge excludes ordinarily active requests from operator
// review. Operators must additionally stop the worker before releasing a hold.
const QuotaExecutionReviewAge = 15 * time.Minute
