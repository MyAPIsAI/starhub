package controller

import (
	"context"
	"starhub/common"
	"starhub/model"
	"testing"
	"time"
)

func TestExportScopeMatchesOwnerAndCompletedTimeBounds(t *testing.T) {
	newTestDB(t)
	u := newUser(t, "export-root", common.RoleRoot, 0)
	other := newUser(t, "export-other", common.RoleUser, 0)
	now := time.Now().Unix()
	for _, entry := range []model.Log{{UserID: u.ID, Status: 2, CreatedAt: now, AdmittedAt: now - 40*86400}, {UserID: other.ID, CreatedAt: now, Status: 1}, {UserID: u.ID, CreatedAt: now + 3600, Status: 1}} {
		if err := model.DB.Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	w := call(CreateExport, testRequest{method: "POST", target: "/api/export", userID: u.ID, role: u.Role, body: `{"type":"requests","range_days":7,"language":"en"}`})
	expectStatus(t, w, 200)
	var record model.ExportRecord
	decodeData(t, w, &record)
	if record.SchemaVersion != 2 || record.TimeBasis != "created_at" || record.Timezone != "UTC" || record.Language != "en" || record.UserID != u.ID || record.Until <= record.From || record.RowCount != 1 {
		t.Fatalf("scope: %+v", record)
	}
	_, total, _, err := model.ListFilteredLogs(context.Background(), model.LogFilters{UserID: u.ID, From: record.From, Until: record.Until}, 1, 20)
	if err != nil || total != int64(record.RowCount) {
		t.Fatalf("scope mismatch %d %v", total, err)
	}
	stored, err := model.GetExport(record.ID)
	if err != nil || stored.Until != record.Until || stored.From != record.From {
		t.Fatal("scope was not persisted")
	}
}
