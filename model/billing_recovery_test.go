package model

import (
	"encoding/json"
	"testing"
)

func TestBillingRecoveryProjectionRequiresStableCompletedEvidence(t *testing.T) {
	newTestDB(t)
	entry := Log{UserID: 1, TokenID: 2, RequestID: "request", QuotaReservationID: "reservation", ErrorCode: "settlement_failed", FailureStage: "billing", Status: 2, HTTPStatus: 500}
	if err := DB.Create(&entry).Error; err != nil {
		t.Fatal(err)
	}
	reservation := QuotaReservation{ID: "reservation", UserID: 1, TokenID: 2, CompletedAt: 123}
	if err := DB.Create(&reservation).Error; err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(entry)
	settlement := QuotaSettlement{ReservationID: reservation.ID, UserID: 1, TokenID: 2, CompletedAt: 123, Payload: string(raw)}
	if err := DB.Create(&settlement).Error; err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"recovered", "foreign", "incomplete", "missing"} {
		rows := []Log{entry}
		want := "unknown"
		switch mode {
		case "recovered":
			want = "recovered"
		case "foreign":
			rows[0].TokenID = 3
		case "incomplete":
			if err := DB.Model(&settlement).Update("completed_at", 0).Error; err != nil {
				t.Fatal(err)
			}
		case "missing":
			rows[0].QuotaReservationID = ""
		}
		if err := projectBillingRecovery(DB, rows); err != nil {
			t.Fatal(err)
		}
		if rows[0].BillingRecoveryStatus != want || rows[0].Status != 2 || rows[0].HTTPStatus != 500 || rows[0].ResponseCompleted || rows[0].Quota != 0 {
			t.Fatalf("%s: %+v", mode, rows[0])
		}
	}
	var stored Log
	if err := DB.First(&stored, entry.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.BillingRecoveredAt != 0 || stored.Status != 2 {
		t.Fatal("read projection changed stored evidence")
	}
}
