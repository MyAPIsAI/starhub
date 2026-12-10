package router

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"sync/atomic"
	"testing"

	"gorm.io/gorm"
	"starhub/model"
	"starhub/relay"
)

type settlementBusyFixture struct{}

func (settlementBusyFixture) Error() string { return "private storage details" }
func (settlementBusyFixture) Code() int     { return 5 }

func TestSettlementRetriesOnlyFrozenTransactionsAndPersistsSafeFailures(t *testing.T) {
	for _, mode := range []string{"transient", "permanent", "persistent-busy", "connection", "timeout"} {
		t.Run(mode, func(t *testing.T) {
			f := newPlaygroundFixture(t)
			f.unlock(t)
			const callback = "test:settlement-diagnostics"
			var attempts atomic.Int32
			if err := model.DB.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
				entry, ok := tx.Statement.Dest.(*model.Log)
				if !ok || entry.Status != 1 {
					return
				}
				n := attempts.Add(1)
				if mode == "connection" {
					tx.AddError(driver.ErrBadConn)
				} else if mode == "timeout" {
					tx.AddError(context.DeadlineExceeded)
				} else if mode == "permanent" {
					tx.AddError(errors.New("private permanent storage details"))
				} else if mode != "transient" || n <= 2 {
					tx.AddError(settlementBusyFixture{})
				}
			}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { model.DB.Callback().Create().Remove(callback) })
			w := f.call("POST", f.path("chat/completions"), playgroundChatBody, f.session)
			if w.Code != 200 || f.hits.Load() != 1 {
				t.Fatalf("upstream was replayed: status=%d hits=%d", w.Code, f.hits.Load())
			}
			var intent model.QuotaSettlement
			if err := model.DB.First(&intent).Error; err != nil {
				t.Fatal(err)
			}
			var entry model.Log
			if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
				t.Fatal(err)
			}
			if mode == "transient" {
				if entry.Status != 1 || intent.CompletedAt == 0 || attempts.Load() != 3 {
					t.Fatalf("short recovery: attempts=%d intent=%+v log=%+v", attempts.Load(), intent, entry)
				}
			} else {
				wantAttempts, kind := int32(1), "other"
				if mode == "persistent-busy" {
					wantAttempts, kind = 3, "lock_timeout"
				} else if mode == "connection" || mode == "timeout" {
					kind = mode
				}
				if attempts.Load() != wantAttempts || intent.CompletedAt != 0 || entry.Status != 2 || entry.FailureStage != "billing" || entry.ErrorCode != "settlement_failed" || !strings.Contains(entry.ErrorMessage, "cause="+kind) || strings.Contains(entry.ErrorMessage, "private") {
					t.Fatalf("failure diagnostics: attempts=%d intent=%+v log=%+v", attempts.Load(), intent, entry)
				}
				model.DB.Callback().Create().Remove(callback)
				for range 2 {
					if err := relay.RetryQuotaSettlement(intent.ID); err != nil {
						t.Fatal(err)
					}
				}
				model.DB.First(&entry, entry.ID)
				if entry.Status != 2 || entry.ErrorCode != "settlement_failed" {
					t.Fatal("recovery rewrote the original failure")
				}
			}
			var consumptions int64
			model.DB.Model(&model.MoneyEntry{}).Where("reservation_id = ? AND kind = 'consumption'", intent.ReservationID).Count(&consumptions)
			if consumptions != 1 || f.hits.Load() != 1 {
				t.Fatalf("duplicate execution: consumptions=%d hits=%d", consumptions, f.hits.Load())
			}
			if err := model.VerifyMoneyLedger(f.user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}
