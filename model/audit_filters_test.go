package model

import (
	"context"
	"fmt"
	"math"
	"testing"
)

func TestAuditFiltersComposeBeforePaginationAndEscapeSearch(t *testing.T) {
	newTestDB(t)
	rows := []AuditLog{
		{UserID: 7, Username: "old-actor", Method: "PUT", Path: "/api/option", Reason: "Rate 10%_!", CreatedAt: 100},
		{UserID: 8, Username: "second", Method: "POST", Path: "/api/option", CreatedAt: 300},
		{UserID: 7, Username: "old-actor", Method: "PUT", Path: "/api/option/UPSTREAM", CreatedAt: 400},
		{UserID: 7, Username: "old-actor", Method: "DELETE", Path: "/api/channel/3", CreatedAt: 500},
	}
	if err := DB.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		filter AuditFilter
		total  int64
		id     int64
	}{
		{AuditFilter{Actor: "old-actor", Method: "PUT"}, 2, rows[2].ID},
		{AuditFilter{Actor: "old-actor", Method: "PUT", Since: 200, Search: "upstream"}, 1, rows[2].ID},
		{AuditFilter{Search: "%_!"}, 1, rows[0].ID},
		{AuditFilter{Search: "SECOND"}, 1, rows[1].ID},
		{AuditFilter{Search: "8"}, 1, rows[1].ID},
		{AuditFilter{Actor: "second", Search: "channel"}, 0, 0},
		{AuditFilter{Search: "' OR 1=1 --"}, 0, 0},
	} {
		logs, total, err := ListAuditLogsFiltered(context.Background(), 1, 1, test.filter)
		if err != nil || total != test.total || (total > 0 && (len(logs) != 1 || logs[0].ID != test.id)) || (total == 0 && len(logs) != 0) {
			t.Fatalf("filter %+v: rows=%+v total=%d err=%v", test.filter, logs, total, err)
		}
	}
	logs, total, err := ListAuditLogsFiltered(context.Background(), 2, 1, AuditFilter{Actor: "old-actor", Method: "PUT"})
	if err != nil || total != 2 || len(logs) != 1 || logs[0].ID != rows[0].ID {
		t.Fatalf("filtered pagination: %+v %d %v", logs, total, err)
	}
	if _, _, err := ListAuditLogsFiltered(context.Background(), math.MaxInt64, 100, AuditFilter{}); err == nil {
		t.Fatal("overflowing offset accepted")
	}
}

func TestAuditOptionsUseRecordedIdentitiesAndBoundTheActorList(t *testing.T) {
	newTestDB(t)
	rows := make([]AuditLog, 202)
	for i := range rows {
		rows[i] = AuditLog{Username: fmt.Sprintf("recorded-%03d", i), Method: "CLI", Path: "/operator/action"}
	}
	if err := DB.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	if err := InsertAuditLog(&AuditLog{Username: rows[201].Username, Method: "PUT", Path: "/api/option"}); err != nil {
		t.Fatal(err)
	}
	options, err := ListAuditFilterOptions(context.Background())
	if err != nil || len(options.Actors) != 200 || !options.ActorsLimited || options.Actors[0] != rows[201].Username || len(options.Methods) != 2 {
		t.Fatalf("incorrect options: %+v %v", options, err)
	}
	logs, total, err := ListAuditLogsFiltered(context.Background(), 1, 20, AuditFilter{Search: rows[0].Username})
	if err != nil || total != 1 || len(logs) != 1 {
		t.Fatalf("older actors are not searchable: %+v %d %v", logs, total, err)
	}
}
