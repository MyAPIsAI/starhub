package model

import (
	"errors"
	"testing"

	"gorm.io/gorm"
	"starhub/common"
)

func TestAdmissionSnapshotRetainsRejectingTransactionAfterFundsChange(t *testing.T) {
	newTestDB(t)
	user, token := newBillingUser(t, 100)
	id := common.NewNanoReservationID()
	if err := ReserveQuota(user.ID, token.ID, false, 199999, id); err != nil {
		t.Fatal(err)
	}
	err := ReserveQuota(user.ID, token.ID, false, 2, common.NewNanoReservationID())
	var admission *QuotaAdmissionError
	if !errors.Is(err, ErrUserQuotaShort) || !errors.As(err, &admission) {
		t.Fatalf("missing account evidence: %v", err)
	}
	if admission.Snapshot.Scope != "account" || admission.Snapshot.RequiredNano != "2" || admission.Snapshot.AvailableNano != "1" || admission.Snapshot.ReservedNano != "199999" {
		t.Fatalf("inexact admission evidence: %+v", admission.Snapshot)
	}
	if err := ReleaseQuota(user.ID, token.ID, false, 199999, id); err != nil {
		t.Fatal(err)
	}
	if admission.Snapshot.AvailableNano != "1" || admission.Snapshot.ReservedNano != "199999" {
		t.Fatal("admission evidence changed after the transaction")
	}
	if err := VerifyMoneyLedger(user.ID); err != nil {
		t.Fatal(err)
	}
}

func TestAdmissionSnapshotDistinguishesLifetimeAndPeriodicLimits(t *testing.T) {
	for _, periodic := range []bool{false, true} {
		t.Run(map[bool]string{false: "lifetime", true: "periodic"}[periodic], func(t *testing.T) {
			newTestDB(t)
			user, token := newBillingUser(t, 1000)
			if err := DB.Transaction(func(tx *gorm.DB) error {
				_, _, err := lockMoneyUser(tx, user.ID)
				return err
			}); err != nil {
				t.Fatal(err)
			}
			fields := map[string]any{"remain_quota": int64(1), "remain_quota_remainder_nano": int64(1)}
			scope := "token_lifetime"
			if periodic {
				fields = map[string]any{"quota_period": "daily", "period_quota_limit": int64(1), "period_quota_limit_remainder_nano": int64(1)}
				scope = "token_period"
			}
			if err := UpdateTokenFields(token.ID, fields); err != nil {
				t.Fatal(err)
			}
			err := ReserveQuota(user.ID, token.ID, false, 2002, common.NewNanoReservationID())
			var admission *QuotaAdmissionError
			if !errors.Is(err, ErrTokenQuotaShort) || !errors.As(err, &admission) || admission.Snapshot.Scope != scope || admission.Snapshot.AvailableNano != "2001" || admission.Snapshot.RequiredNano != "2002" {
				t.Fatalf("missing exact %s evidence: %v %+v", scope, err, admission)
			}
			if periodic && admission.Snapshot.PeriodID <= 0 {
				t.Fatal("missing period identity")
			}
			if err := VerifyMoneyLedger(user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestLegacyAdmissionSnapshotExcludesRolledBackReceipt(t *testing.T) {
	newTestDB(t)
	user, token := newBillingUser(t, 100)
	if err := UpdateTokenFields(token.ID, map[string]any{"remain_quota": int64(1)}); err != nil {
		t.Fatal(err)
	}
	err := ReserveQuota(user.ID, token.ID, false, 2, "legacy-rejection")
	var admission *QuotaAdmissionError
	if !errors.As(err, &admission) || admission.Snapshot.RequiredNano != "4000" || admission.Snapshot.AvailableNano != "2000" || admission.Snapshot.ReservedNano != "0" {
		t.Fatalf("rolled-back reservation leaked into evidence: %v %+v", err, admission)
	}
	var receipts int64
	DB.Model(&QuotaReservation{}).Where("id = ?", "legacy-rejection").Count(&receipts)
	if receipts != 0 {
		t.Fatal("rejected receipt was committed")
	}
}
