package model

import (
	"errors"
	"testing"

	"gorm.io/gorm"
	"starhub/common"
)

type freezeBusyFixture struct{}

func (freezeBusyFixture) Error() string { return "fixture storage contention" }
func (freezeBusyFixture) Code() int     { return 5 }

func TestQuotaSettlementReportsActualStageAttempts(t *testing.T) {
	for _, mode := range []string{"first", "second", "third-failed", "permanent", "materialize-failed"} {
		t.Run(mode, func(t *testing.T) {
			newTestDB(t)
			u, key := newBillingUser(t, 1000)
			id := common.NewNanoReservationID()
			if err := ReserveQuota(u.ID, key.ID, false, 80, id); err != nil {
				t.Fatal(err)
			}
			count := 0
			DB.Callback().Update().Before("gorm:update").Register("test:freeze-count", func(tx *gorm.DB) {
				fields, ok := tx.Statement.Dest.(map[string]any)
				if tx.Statement.Table != "quota_reservations" || !ok || fields["settlement_snapshot"] == nil {
					return
				}
				count++
				if mode == "permanent" {
					tx.AddError(ErrMoneyConflict)
				} else if mode == "third-failed" || mode == "second" && count == 1 || mode == "materialize-failed" && count < 3 {
					tx.AddError(freezeBusyFixture{})
				}
			})
			t.Cleanup(func() { DB.Callback().Update().Remove("test:freeze-count") })
			DB.Callback().Create().Before("gorm:create").Register("test:materialize-count", func(tx *gorm.DB) {
				if mode == "materialize-failed" && tx.Statement.Table == "quota_settlements" {
					tx.AddError(errors.New("fixture unavailable intent table"))
				}
			})
			t.Cleanup(func() { DB.Callback().Create().Remove("test:materialize-count") })
			_, diagnostics, err := RecordQuotaSettlementWithDiagnostics(u.ID, key.ID, false, -30, 50, &Log{QuotaReservationID: id, AmountUnit: common.MoneyUnitNano, Status: 1})
			want := map[string]int{"first": 1, "second": 2, "third-failed": 3, "permanent": 1, "materialize-failed": 3}[mode]
			if count != want || diagnostics.FreezeAttempts != want {
				t.Fatalf("guessed attempt count: count=%d diagnostics=%+v", count, diagnostics)
			}
			if mode == "third-failed" || mode == "permanent" {
				if err == nil || diagnostics.Phase != "freeze" || diagnostics.MaterializeAttempts != 0 {
					t.Fatalf("freeze diagnostics: %v %+v", err, diagnostics)
				}
			} else if diagnostics.Phase != "materialize" || diagnostics.MaterializeAttempts != 1 || diagnostics.ConfirmationReads != 1 {
				t.Fatalf("materialize diagnostics: %+v", diagnostics)
			}
			if mode == "permanent" && !errors.Is(err, ErrMoneyConflict) {
				t.Fatal("diagnostics lost the error chain")
			}
			if mode == "materialize-failed" && !QuotaSettlementRecorded(err) {
				t.Fatal("diagnostics lost durable anchor ownership")
			}
		})
	}
}
