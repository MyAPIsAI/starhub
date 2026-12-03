package model

import (
	"fmt"
	"math/big"
	"testing"
	"time"

	"gorm.io/gorm"
)

func billingOverviewAt(t *testing.T, userID int64, now time.Time) (*BillingOverview, error) {
	t.Helper()
	return readBillingOverview(t.Context(), userID, func() time.Time { return now })
}

func billingOverviewFixture(t *testing.T, count int) (time.Time, MoneyAccount) {
	t.Helper()
	newTestDB(t)
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	account := MoneyAccount{UserID: 7, Sequence: int64(count), AvailableNano: "100000000000", ReservedNano: "0", SpentNano: "0"}
	entries := make([]MoneyEntry, count)
	for i := range entries {
		entries[i] = MoneyEntry{UserID: 7, Sequence: int64(i + 1), OperationID: fmt.Sprintf("fixture-%d", i), Kind: "reservation", CreatedAt: now.Add(-time.Hour).Unix(), AvailableDeltaNano: "0", ReservedDeltaNano: "0", SpentDeltaNano: "0", AvailableAfterNano: account.AvailableNano, ReservedAfterNano: "0", SpentAfterNano: "0"}
	}
	entries[0].Kind = "opening"
	entries[0].CreatedAt = now.AddDate(0, 0, -9).Unix()
	entries[0].AvailableDeltaNano = account.AvailableNano
	if err := DB.CreateInBatches(entries, 100).Error; err != nil {
		t.Fatal(err)
	}
	if err := DB.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	return now, account
}

func TestBillingOverviewCoversJournalBeyondFirstThousandRows(t *testing.T) {
	now, account := billingOverviewFixture(t, 1205)
	result, err := billingOverviewAt(t, account.UserID, now)
	if err != nil || result == nil || result.Revision != 1205 || len(result.Series) != 30 {
		t.Fatalf("large journal unavailable: %+v %v", result, err)
	}
	if result.Series[0].Exact != nil || result.Series[29].Exact == nil || *result.Series[29].Exact != account.AvailableNano || result.Credits != "0" || result.Spent != "0" || result.Latest != nil {
		t.Fatalf("opening was promoted or history was fabricated: %+v", result)
	}
}

func TestBillingOverviewExactFundingExcludesHoldsAndOpening(t *testing.T) {
	now, account := billingOverviewFixture(t, 6)
	account.AvailableNano = "9007299254740986"
	account.SpentNano = "502"
	rows := []MoneyEntry{
		{Sequence: 1, Kind: "opening", CreatedAt: now.AddDate(0, 0, -2).Unix(), SpentDeltaNano: "500"},
		{Sequence: 2, Kind: "admin_credit", AvailableDeltaNano: "9007199254740993", ReservedDeltaNano: "0", SpentDeltaNano: "0"},
		{Sequence: 3, Kind: "reservation", AvailableDeltaNano: "-3", ReservedDeltaNano: "3", SpentDeltaNano: "0"},
		{Sequence: 4, Kind: "consumption", AvailableDeltaNano: "1", ReservedDeltaNano: "-3", SpentDeltaNano: "2"},
		{Sequence: 5, Kind: "admin_debit", AvailableDeltaNano: "-5", ReservedDeltaNano: "0", SpentDeltaNano: "0"},
		{Sequence: 6, Kind: "release", AvailableDeltaNano: "0", ReservedDeltaNano: "0", SpentDeltaNano: "0"},
	}
	available, held, used := big.NewInt(100000000000), new(big.Int), big.NewInt(500)
	for _, row := range rows {
		updates := map[string]any{"kind": row.Kind, "spent_delta_nano": row.SpentDeltaNano}
		if row.Sequence != 1 {
			updates["available_delta_nano"], updates["reserved_delta_nano"] = row.AvailableDeltaNano, row.ReservedDeltaNano
			for _, pair := range []struct {
				value *big.Int
				delta string
			}{{available, row.AvailableDeltaNano}, {held, row.ReservedDeltaNano}, {used, row.SpentDeltaNano}} {
				delta, ok := new(big.Int).SetString(pair.delta, 10)
				if !ok {
					t.Fatal("invalid fixture amount")
				}
				pair.value.Add(pair.value, delta)
			}
		} else {
			updates["created_at"] = row.CreatedAt
		}
		updates["available_after_nano"], updates["reserved_after_nano"], updates["spent_after_nano"] = available.String(), held.String(), used.String()
		if err := DB.Model(&MoneyEntry{}).Where("user_id = ? AND sequence = ?", account.UserID, row.Sequence).Updates(updates).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := DB.Save(&account).Error; err != nil {
		t.Fatal(err)
	}
	result, err := billingOverviewAt(t, account.UserID, now)
	if err != nil || result.Credits != "9007199254740993" || result.CreditCount != 1 || result.Debits != "-5" || result.Spent != "2" || result.Latest == nil || result.Latest.Amount != result.Credits {
		t.Fatalf("exact funding classification changed: %+v %v", result, err)
	}
}

func TestBillingOverviewCarriesOldAnchorAndFindsOlderFunding(t *testing.T) {
	now, account := billingOverviewFixture(t, 3)
	for sequence, age := range []int{90, 60, 45} {
		updates := map[string]any{"created_at": now.AddDate(0, 0, -age).Unix()}
		if sequence == 1 {
			updates["kind"], updates["available_delta_nano"] = "admin_credit", "1"
		}
		if err := DB.Model(&MoneyEntry{}).Where("user_id = ? AND sequence = ?", account.UserID, sequence+1).Updates(updates).Error; err != nil {
			t.Fatal(err)
		}
	}
	result, err := billingOverviewAt(t, account.UserID, now)
	if err != nil || result.Latest == nil || result.Latest.Amount != "1" || result.Credits != "0" || result.Days != nil {
		t.Fatalf("old funding/anchor lost: %+v %v", result, err)
	}
	for _, point := range result.Series {
		if point.Exact == nil || *point.Exact != account.AvailableNano {
			t.Fatal("unchanged day was not carried forward", point)
		}
	}
}

func TestBillingOverviewRejectsIncompleteOrChangedHistory(t *testing.T) {
	for _, mode := range []string{"missing-head", "sequence-gap", "changed-head", "future", "reversed-time"} {
		t.Run(mode, func(t *testing.T) {
			now, account := billingOverviewFixture(t, 4)
			var err error
			switch mode {
			case "missing-head":
				err = DB.Where("user_id = ? AND sequence = ?", account.UserID, 4).Delete(&MoneyEntry{}).Error
			case "sequence-gap":
				err = DB.Where("user_id = ? AND sequence = ?", account.UserID, 2).Delete(&MoneyEntry{}).Error
			case "changed-head":
				err = DB.Model(&MoneyAccount{}).Where("user_id = ?", account.UserID).Update("available_nano", "1").Error
			case "future":
				err = DB.Model(&MoneyEntry{}).Where("user_id = ? AND sequence = ?", account.UserID, 4).Update("created_at", now.Add(time.Hour).Unix()).Error
			case "reversed-time":
				err = DB.Model(&MoneyEntry{}).Where("user_id = ? AND sequence = ?", account.UserID, 3).Update("created_at", now.Unix()).Error
			}
			if err != nil {
				t.Fatal(err)
			}
			if result, err := billingOverviewAt(t, account.UserID, now); err == nil || result != nil {
				t.Fatal("unverified summary published", result, err)
			}
		})
	}
}

func TestBillingOverviewUsesPriorSevenDaysAndUTCMonth(t *testing.T) {
	now, account := billingOverviewFixture(t, 2)
	stamp := time.Date(2026, 11, 30, 23, 59, 59, 0, time.UTC)
	account.AvailableNano, account.SpentNano = "99999999993", "7"
	if err := DB.Save(&account).Error; err != nil {
		t.Fatal(err)
	}
	if err := DB.Model(&MoneyEntry{}).Where("user_id = ? AND sequence = 2", account.UserID).Updates(map[string]any{"kind": "consumption", "created_at": stamp.Unix(), "available_delta_nano": "-7", "available_after_nano": account.AvailableNano, "spent_delta_nano": "7", "spent_after_nano": "7"}).Error; err != nil {
		t.Fatal(err)
	}
	result, err := billingOverviewAt(t, account.UserID, now.In(time.FixedZone("offset", 8*3600)))
	if err != nil || result.Month != "2026-12-01" || result.Spent != "0" || result.Days == nil || *result.Days != account.AvailableNano {
		t.Fatalf("UTC week/month changed: %+v %v", result, err)
	}
}

func TestBillingOverviewKeepsSnapshotDuringConcurrentPosting(t *testing.T) {
	now, account := billingOverviewFixture(t, 2)
	posted := false
	result, err := readBillingOverview(t.Context(), account.UserID, func() time.Time {
		entry := MoneyEntry{UserID: account.UserID, Sequence: 3, OperationID: "concurrent-funding", Kind: "admin_credit", CreatedAt: now.Add(-time.Minute).Unix(), AvailableDeltaNano: "1", ReservedDeltaNano: "0", SpentDeltaNano: "0", AvailableAfterNano: "100000000001", ReservedAfterNano: "0", SpentAfterNano: "0"}
		if err := DB.Transaction(func(tx *gorm.DB) error {
			if err := tx.Create(&entry).Error; err != nil {
				return err
			}
			return tx.Model(&MoneyAccount{}).Where("user_id = ?", account.UserID).Updates(map[string]any{"sequence": 3, "available_nano": entry.AvailableAfterNano}).Error
		}); err != nil {
			t.Errorf("concurrent posting failed: %v", err)
		} else {
			posted = true
		}
		return now
	})
	if !posted || err != nil || result == nil {
		t.Fatalf("snapshot failed: %+v %v", result, err)
	}
	if result.Revision != 2 || *result.Series[29].Exact != account.AvailableNano || result.Credits != "0" || result.Latest != nil {
		t.Fatalf("overview mixed committed revisions: %+v", result)
	}
	next, err := billingOverviewAt(t, account.UserID, now)
	if err != nil || next == nil || next.Revision != 3 || *next.Series[29].Exact != "100000000001" || next.Credits != "1" || next.Latest == nil {
		t.Fatalf("next snapshot lost committed funding: %+v %v", next, err)
	}
}
