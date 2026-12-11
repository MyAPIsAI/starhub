package model

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"errors"
	"fmt"
	"gorm.io/gorm"
	"starhub/common"
)

func TestSettlementJournalRestartsAndReplaysFrozenNanoBillOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "restart.db")
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { CloseDB() })
	u, key := newBillingUser(t, 1000)
	id := common.NewNanoReservationID()
	if err := ReserveQuota(u.ID, key.ID, false, 80, id); err != nil {
		t.Fatal(err)
	}
	if err := MarkQuotaExecutionStarted(context.Background(), u.ID, key.ID, id, "journal-execution"); err != nil {
		t.Fatal(err)
	}
	entry := &Log{QuotaReservationID: id, AmountUnit: common.MoneyUnitNano, RequestID: "journal-execution", Model: "frozen-model", Status: 1, PromptTokens: 7, CompletionTokens: 3}
	for range 2 {
		if err := JournalQuotaSettlement(u.ID, key.ID, false, -29, 51, entry); err != nil {
			t.Fatal(err)
		}
	}
	if err := CloseDB(); err != nil {
		t.Fatal(err)
	}
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	var workers sync.WaitGroup
	for range 2 {
		workers.Go(func() { _, _ = ReplayQuotaSettlements(context.Background(), 20) })
	}
	workers.Wait()
	if _, err := ReplayQuotaSettlements(context.Background(), 20); err != nil {
		t.Fatal(err)
	}
	var count int64
	DB.Model(&MoneyEntry{}).Where("reservation_id = ? AND kind = 'consumption'", id).Count(&count)
	if count != 1 {
		t.Fatalf("duplicate consumption: %d", count)
	}
	var log Log
	if err := DB.Where("request_id = ?", entry.RequestID).First(&log).Error; err != nil {
		t.Fatal(err)
	}
	if log.QuotaRemainderNano != 51 || log.Model != "frozen-model" || log.PromptTokens != 7 {
		t.Fatalf("frozen bill changed: %+v", log)
	}
	if err := VerifyMoneyLedger(u.ID); err != nil {
		t.Fatal(err)
	}
}

func TestSettlementJournalKeepsConflictsAndCorruptionForReview(t *testing.T) {
	newTestDB(t)
	u, key := newBillingUser(t, 1000)
	id := common.NewNanoReservationID()
	if err := ReserveQuota(u.ID, key.ID, false, 80, id); err != nil {
		t.Fatal(err)
	}
	entry := &Log{QuotaReservationID: id, AmountUnit: common.MoneyUnitNano, RequestID: "conflict", Status: 1}
	if _, err := RecordQuotaSettlement(u.ID, key.ID, false, -30, 50, entry); err != nil {
		t.Fatal(err)
	}
	if err := JournalQuotaSettlement(u.ID, key.ID, false, -29, 51, entry); err != nil {
		t.Fatal(err)
	}
	if _, err := ReplayQuotaSettlements(context.Background(), 20); err == nil {
		t.Fatal("conflicting bill was applied")
	}
	var consumed int64
	DB.Model(&MoneyEntry{}).Where("reservation_id = ? AND kind = 'consumption'", id).Count(&consumed)
	if consumed != 0 {
		t.Fatal("conflict changed money")
	}
	if pending, err := HasSettlementRecoveryBill(id); err != nil || !pending {
		t.Fatalf("conflict disappeared: %v", err)
	}
	if err := os.WriteFile(filepath.Join(settlementJournalDirectory(), "corrupt.json"), []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := ReplayQuotaSettlements(context.Background(), 20); err == nil {
		t.Fatal("corruption was accepted")
	}
}

func TestUncertainQuotaReleaseRequiresReviewAndAtomicAudit(t *testing.T) {
	newTestDB(t)
	u, key := newBillingUser(t, 1000)
	id := common.NewNanoReservationID()
	if err := ReserveQuota(u.ID, key.ID, false, 80, id); err != nil {
		t.Fatal(err)
	}
	if err := MarkQuotaExecutionStarted(context.Background(), u.ID, key.ID, id, "uncertain-execution"); err != nil {
		t.Fatal(err)
	}
	MarkQuotaRecoveryRequired(id)
	audit := AuditLog{Username: "fixture-operator", Reason: "Stopped worker and verified no billable execution"}
	if err := ReleaseUncertainQuotaReservation(id, "uncertain-execution", true, audit); err == nil {
		t.Fatal("active hold released")
	}
	DB.Model(&QuotaReservation{}).Where("id = ?", id).UpdateColumn("execution_started_at", time.Now().Add(-time.Hour).Unix())
	if err := ReleaseUncertainQuotaReservation(id, "uncertain-execution", false, audit); err == nil {
		t.Fatal("release without stopped worker confirmation")
	}
	if err := ReleaseUncertainQuotaReservation(id, "wrong-request", true, audit); err == nil {
		t.Fatal("release without matching execution")
	}
	const callback = "test:release-audit-failure"
	DB.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "audit_logs" {
			tx.AddError(errors.New("audit unavailable"))
		}
	})
	if err := ReleaseUncertainQuotaReservation(id, "uncertain-execution", true, audit); err == nil {
		t.Fatal("release without committed audit")
	}
	DB.Callback().Create().Remove(callback)
	var stillHeld QuotaReservation
	DB.First(&stillHeld, "id = ?", id)
	if stillHeld.CompletedAt != 0 || stillHeld.RecoveryRequiredAt == 0 {
		t.Fatal("failed audit partially released the hold")
	}
	if err := ReleaseUncertainQuotaReservation(id, "uncertain-execution", true, audit); err != nil {
		t.Fatal(err)
	}
	var audits int64
	DB.Model(&AuditLog{}).Where("request_id = ? AND method = 'CLI'", "uncertain-execution").Count(&audits)
	if audits != 1 {
		t.Fatal("missing release audit")
	}
	if err := ReleaseUncertainQuotaReservation(id, "uncertain-execution", true, audit); err == nil {
		t.Fatal("release repeated")
	}
	if err := VerifyMoneyLedger(u.ID); err != nil {
		t.Fatal(err)
	}
}

func TestFullSettlementJournalBlocksNewSendsButCanDrain(t *testing.T) {
	newTestDB(t)
	u, key := newBillingUser(t, 1000)
	id := common.NewNanoReservationID()
	if err := ReserveQuota(u.ID, key.ID, false, 80, id); err != nil {
		t.Fatal(err)
	}
	if err := JournalQuotaSettlement(u.ID, key.ID, false, -30, 50, &Log{QuotaReservationID: id, AmountUnit: common.MoneyUnitNano, RequestID: "capacity", Status: 1}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < settlementJournalLimit-1; i++ {
		if err := os.WriteFile(filepath.Join(settlementJournalDirectory(), fmt.Sprintf("stale-%d.tmp", i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := CheckSettlementRecoveryStorage(); err == nil {
		t.Fatal("full storage admitted a new paid call")
	}
	if n, err := ReplayQuotaSettlements(context.Background(), 20); err != nil || n != 1 {
		t.Fatalf("full journal could not drain: n=%d err=%v", n, err)
	}
	if err := CheckSettlementRecoveryStorage(); err != nil {
		t.Fatalf("storage did not recover after draining: %v", err)
	}
}
