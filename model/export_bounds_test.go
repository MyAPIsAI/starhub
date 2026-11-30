package model

import "testing"

func TestExportRangeDoesNotSilentlyStopAtTenThousand(t *testing.T) {
	newTestDB(t)
	entries := make([]Log, 10001)
	for i := range entries {
		entries[i] = Log{UserID: 1, CreatedAt: 100, Status: 1}
	}
	if err := DB.CreateInBatches(entries, 100).Error; err != nil {
		t.Fatal(err)
	}
	for _, entry := range []Log{{UserID: 1, CreatedAt: 99, Status: 1}, {UserID: 1, CreatedAt: 101, Status: 1}, {UserID: 2, CreatedAt: 100, Status: 1}} {
		if err := DB.Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	rows, err := ListLogsSince(1, 100, 101)
	if err != nil || len(rows) != 10001 {
		t.Fatalf("export truncated or included out-of-scope records: %d %v", len(rows), err)
	}
}
