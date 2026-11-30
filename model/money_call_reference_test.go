package model

import "testing"

func TestMoneyCallFilterIncludesReservationAndKeepsOwnerScope(t *testing.T) {
	newTestDB(t)
	rows := []MoneyEntry{
		{UserID: 1, Sequence: 1, OperationID: "call-reserve", ReservationID: "reservation", Kind: "reservation"},
		{UserID: 1, Sequence: 2, OperationID: "call-settle", ReservationID: "reservation", LogID: 42, Kind: "consumption"},
		{UserID: 1, Sequence: 3, OperationID: "other-call", ReservationID: "other", LogID: 43, Kind: "consumption"},
		{UserID: 2, Sequence: 1, OperationID: "other-owner", ReservationID: "reservation", LogID: 42, Kind: "consumption"},
	}
	for _, row := range rows {
		if err := DB.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	got, count, err := ListMoneyEntries(1, 1, 10, 42)
	if err != nil || count != 2 || len(got) != 2 {
		t.Fatalf("entries=%+v count=%d error=%v", got, count, err)
	}
	for _, row := range got {
		if row.UserID != 1 || row.OperationID != "call-reserve" && row.OperationID != "call-settle" {
			t.Fatalf("unrelated entry exposed: %+v", row)
		}
	}
	all, count, err := ListMoneyEntries(1, 1, 10)
	if err != nil || count != 3 || len(all) != 3 {
		t.Fatalf("unfiltered entries changed: %d %v", count, err)
	}
}
