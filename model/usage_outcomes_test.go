package model

import (
	"testing"
	"time"
)

func TestUsageOutcomesRetainUnknownModelsAndCancellations(t *testing.T) {
	newTestDB(t)
	now := time.Now().Unix()
	for _, row := range []Log{
		{UserID: 1, Model: "", Status: 2, CreatedAt: now},
		{UserID: 1, Model: "mixed", Status: 1, CreatedAt: now},
		{UserID: 1, Model: "mixed", Status: 3, CreatedAt: now},
		{UserID: 2, Model: "private", Status: 1, CreatedAt: now},
	} {
		if err := DB.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	days, err := SummarizeLogsByDay(1, now-60)
	if err != nil || len(days) != 1 || days[0].Requests != 3 || days[0].SuccessCount != 1 || days[0].FailedCount != 1 || days[0].CancelledCount != 1 {
		t.Fatalf("daily outcomes: %+v %v", days, err)
	}
	rows, err := SummarizeLogsByModel(1, now-60)
	if err != nil || len(rows) != 2 || rows[0].Model != "" || rows[0].SuccessCount != 0 || rows[0].FailedCount != 1 || rows[1].Requests != 2 || rows[1].SuccessCount != 1 || rows[1].CancelledCount != 1 {
		t.Fatalf("model outcomes: %+v %v", rows, err)
	}
}
