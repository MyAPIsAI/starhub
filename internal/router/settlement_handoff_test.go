package router

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"starhub/model"
	"starhub/service"
)

func TestFreezeFailureRetainsExecutedBillForRecoveryOrReview(t *testing.T) {
	for _, mode := range []string{"journal", "both-stores-fail"} {
		t.Run(mode, func(t *testing.T) {
			f := newPlaygroundFixture(t)
			f.unlock(t)
			dir := filepath.Join(t.TempDir(), "settlements")
			t.Setenv("STARHUB_SETTLEMENT_JOURNAL_DIR", dir)
			blocked := filepath.Join(t.TempDir(), "not-a-directory")
			if err := os.WriteFile(blocked, []byte("fixture"), 0600); err != nil {
				t.Fatal(err)
			}
			const callback = "test:freeze-handoff"
			model.DB.Callback().Update().Before("gorm:update").Register(callback, func(tx *gorm.DB) {
				fields, ok := tx.Statement.Dest.(map[string]any)
				if tx.Statement.Table == "quota_reservations" && ok && fields["settlement_snapshot"] != nil {
					tx.AddError(errors.New("private freeze failure"))
					if mode == "both-stores-fail" {
						_ = os.Setenv("STARHUB_SETTLEMENT_JOURNAL_DIR", blocked)
					}
				}
			})
			t.Cleanup(func() { model.DB.Callback().Update().Remove(callback) })
			w := f.call("POST", f.path("chat/completions"), playgroundChatBody, f.session)
			var entry model.Log
			if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
				t.Fatal(err)
			}
			var hold model.QuotaReservation
			if err := model.DB.Where("user_id = ?", f.user.ID).First(&hold).Error; err != nil {
				t.Fatal(err)
			}
			if w.Code != 200 || f.hits.Load() != 1 || !entry.ResponseCompleted || entry.ErrorCode != "settlement_failed" || hold.Released || hold.CompletedAt != 0 || hold.ExecutionRequestID != entry.RequestID || hold.RecoveryRequiredAt == 0 || strings.Contains(entry.ErrorMessage, "private") {
				t.Fatalf("unsafe failed handoff: status=%d hits=%d log=%+v hold=%+v", w.Code, f.hits.Load(), entry, hold)
			}
			if err := model.ReleaseQuota(f.user.ID, f.token.ID, false, hold.Amount, hold.ID); !errors.Is(err, model.ErrQuotaReservation) {
				t.Fatalf("recovery hold was ordinarily refunded: %v", err)
			}
			model.DB.Callback().Update().Remove(callback)
			_ = os.Setenv("STARHUB_SETTLEMENT_JOURNAL_DIR", dir)
			for range 2 {
				service.RetryPendingQuotaSettlementsOnce(context.Background())
			}
			var consumed int64
			model.DB.Model(&model.MoneyEntry{}).Where("reservation_id = ? AND kind = 'consumption'", hold.ID).Count(&consumed)
			if mode == "journal" {
				if consumed != 1 || !strings.Contains(entry.ErrorMessage, "handoff=journal") {
					t.Fatalf("bill not recovered exactly once: %d %+v", consumed, entry)
				}
				model.DB.First(&entry, entry.ID)
				if entry.Status != 2 || entry.BillingRecoveredAt == 0 {
					t.Fatal("recovery lost original response outcome")
				}
			} else {
				if consumed != 0 || !strings.Contains(entry.ErrorMessage, "recorded=false") || !strings.Contains(entry.ErrorMessage, "review_required") {
					t.Fatal("missing evidence was treated as a recoverable bill")
				}
				model.DB.Model(&hold).UpdateColumn("execution_started_at", time.Now().Add(-time.Hour).Unix())
				rows, err := model.ListUncertainQuotaReservations(context.Background(), 200)
				if err != nil || len(rows) != 1 {
					t.Fatalf("missing review anchor: %v %+v", err, rows)
				}
			}
			if f.hits.Load() != 1 {
				t.Fatal("billing recovery replayed the model")
			}
			if err := model.VerifyMoneyLedger(f.user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestRecoveryStorageFailureRejectsBeforePaidSend(t *testing.T) {
	f := newPlaygroundFixture(t)
	f.unlock(t)
	blocked := filepath.Join(t.TempDir(), "blocked")
	if err := os.WriteFile(blocked, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STARHUB_SETTLEMENT_JOURNAL_DIR", blocked)
	w := f.call("POST", f.path("chat/completions"), playgroundChatBody, f.session)
	if w.Code != 503 || f.hits.Load() != 0 {
		t.Fatalf("paid send with unhealthy recovery storage: %d %d", w.Code, f.hits.Load())
	}
	var hold model.QuotaReservation
	if err := model.DB.Where("user_id = ?", f.user.ID).First(&hold).Error; err != nil {
		t.Fatal(err)
	}
	if !hold.Released || hold.ExecutionStartedAt != 0 {
		t.Fatalf("unsent reservation was retained: %+v", hold)
	}
	if err := model.VerifyMoneyLedger(f.user.ID); err != nil {
		t.Fatal(err)
	}
}
