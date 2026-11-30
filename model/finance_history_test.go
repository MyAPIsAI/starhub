package model

import (
	"context"
	"gorm.io/gorm"
	"testing"
	"time"
)

func TestFinanceHistoryCutoffsUnknownOpeningAndReadOnly(t *testing.T) {
	newTestDB(t)
	user, _ := newBillingUser(t, 1000)
	if _, err := ReadMoneyAccount(user.ID); err != nil {
		t.Fatal(err)
	}
	for _, op := range []string{"first", "second"} {
		if err := DB.Transaction(func(tx *gorm.DB) error { return chargeOneNano(tx, user.ID, op) }); err != nil {
			t.Fatal(err)
		}
	}
	for seq, at := range map[int64]int64{1: 86410, 2: 172800, 3: 259200} {
		if err := DB.Model(&MoneyEntry{}).Where("user_id = ? AND sequence = ?", user.ID, seq).Update("created_at", at).Error; err != nil {
			t.Fatal(err)
		}
	}
	day, _ := BusinessDayForDate("1970-01-02", "UTC", "", 0)
	record := ReconciliationRecord{UserID: user.ID, Date: day.BusinessDate, BusinessDaySnapshot: day, ReportKey: "fixture", Revision: 2, AccountingVersion: 3, State: "difference", DifferenceNano: "1"}
	if err := DB.Create(&record).Error; err != nil {
		t.Fatal(err)
	}
	report, err := ReadFinanceHistory(context.Background(), user.ID, 86400, 259200)
	if err != nil {
		t.Fatal(err)
	}
	if !report.CurrentLedgerVerified || !report.ChronologyVerified || report.CurrentSequence != 3 || len(report.Days) != 2 || len(report.Entries) != 2 || len(report.Reconciliations) != 1 {
		t.Fatalf("wrong snapshot %+v", report)
	}
	if report.Days[0].Opening != nil || report.Days[0].Closing.AvailableNano != "2000000" || report.Days[1].Opening.AvailableNano != "2000000" || report.Days[1].Closing.AvailableNano != "1999999" || report.Days[1].AvailableChangeNano != "-1" || report.Days[1].SpentChangeNano != "1" {
		t.Fatalf("wrong cutoffs %+v", report.Days)
	}
	var entries, records int64
	DB.Model(&MoneyEntry{}).Count(&entries)
	DB.Model(&ReconciliationRecord{}).Count(&records)
	if entries != 3 || records != 1 {
		t.Fatal("read mutated accounting")
	}
	if err := DB.Model(&User{}).Where("id = ?", user.ID).Update("quota_remainder_nano", 123).Error; err != nil {
		t.Fatal(err)
	}
	report, err = ReadFinanceHistory(context.Background(), user.ID, 86400, 259200)
	if err != nil || report.CurrentLedgerVerified {
		t.Fatalf("projection drift hidden: %+v %v", report, err)
	}
	if err := DB.Model(&MoneyEntry{}).Where("user_id = ? AND sequence = 3", user.ID).Update("created_at", 86411).Error; err != nil {
		t.Fatal(err)
	}
	report, err = ReadFinanceHistory(context.Background(), user.ID, 86400, 259200)
	if err != nil || report.ChronologyVerified || report.Days[1].Closing != nil {
		t.Fatalf("clock reversal hidden: %+v %v", report, err)
	}
	now := time.Now().Unix()
	if err := DB.Model(&MoneyEntry{}).Where("user_id = ? AND sequence = 3", user.ID).Update("created_at", now+60).Error; err != nil {
		t.Fatal(err)
	}
	report, err = ReadFinanceHistory(context.Background(), user.ID, now/86400*86400, (now/86400+1)*86400)
	if err != nil || report.ChronologyVerified || len(report.Entries) != 0 || report.Days[0].Closing != nil || report.Days[0].Cutoff != report.ReadAt+1 {
		t.Fatalf("future posting crossed read cutoff: %+v %v", report, err)
	}
}

func TestFinanceHistoryDoesNotCreateMissingLedger(t *testing.T) {
	newTestDB(t)
	user, _ := newBillingUser(t, 1000)
	report, err := ReadFinanceHistory(context.Background(), user.ID, 86400, 172800)
	if err != nil {
		t.Fatal(err)
	}
	if report.LedgerAvailable || report.Days[0].Closing != nil {
		t.Fatal("invented historical balance")
	}
	var count int64
	DB.Model(&MoneyAccount{}).Where("user_id = ?", user.ID).Count(&count)
	if count != 0 {
		t.Fatal("read initialized ledger")
	}
}
