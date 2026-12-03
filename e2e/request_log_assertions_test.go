package main

import (
	"testing"

	"starhub/common"
	"starhub/model"
)

// assertObservedRequestLogs distinguishes completed calls from unbilled denials.
func assertObservedRequestLogs(t *testing.T, userID int64, name string, successes, denials int) []model.Log {
	t.Helper()
	logs, total, err := model.ListLogs(userID, 1, 100, name)
	if err != nil || total != int64(successes+denials) || len(logs) != successes+denials {
		t.Fatalf("request logs: total=%d rows=%d want=%d err=%v", total, len(logs), successes+denials, err)
	}
	var completed []model.Log
	rejected := 0
	for _, entry := range logs {
		if !entry.RequestObserved || entry.RequestID == "" {
			t.Fatalf("request observation missing: %+v", entry)
		}
		if entry.Status == 1 && !entry.AdmissionRejected {
			completed = append(completed, entry)
			continue
		}
		if entry.Status != 2 || !entry.AdmissionRejected || entry.UpstreamAttempts != 0 || entry.Quota != 0 || entry.QuotaRemainderNano != 0 || entry.UnfundedQuota != 0 || entry.UnfundedQuotaRemainderNano != 0 || entry.QuotaReservationID != "" {
			t.Fatalf("denial reached billing or upstream: %+v", entry)
		}
		rejected++
	}
	if len(completed) != successes || rejected != denials {
		t.Fatalf("request outcomes: successes=%d denials=%d want=%d/%d", len(completed), rejected, successes, denials)
	}
	return completed
}

// assertSingleAsyncSettlement checks money linkage, not just the number of logs.
func assertSingleAsyncSettlement(t *testing.T, userID int64, name string) model.Log {
	t.Helper()
	logs, total, err := model.ListLogs(userID, 1, 100, name)
	if err != nil || total != 2 || len(logs) != 2 {
		t.Fatalf("async submission and settlement logs: total=%d logs=%+v err=%v", total, logs, err)
	}
	var settlement model.Log
	observations, settlements := 0, 0
	for _, entry := range logs {
		if entry.RequestObserved {
			if entry.Status != 1 || entry.AdmissionRejected || entry.RequestID == "" || entry.Quota != 0 || entry.QuotaRemainderNano != 0 || entry.QuotaReservationID != "" {
				t.Fatalf("async submission was charged: %+v", entry)
			}
			observations++
		} else {
			settlement = entry
			settlements++
		}
	}
	if observations != 1 || settlements != 1 || settlement.QuotaReservationID == "" {
		t.Fatalf("async record roles: observations=%d settlements=%d bill=%+v", observations, settlements, settlement)
	}
	var entries []model.MoneyEntry
	if err := model.DB.Where("user_id = ? AND kind = ?", userID, "consumption").Find(&entries).Error; err != nil || len(entries) != 1 {
		t.Fatalf("async must settle money once: entries=%+v err=%v", entries, err)
	}
	entry := entries[0]
	if entry.LogID != settlement.ID || entry.ReservationID != settlement.QuotaReservationID || entry.SpentDeltaNano != common.QuotaMoney(settlement.Quota, settlement.QuotaRemainderNano).String() {
		t.Fatalf("async journal disagrees with bill: entry=%+v bill=%+v", entry, settlement)
	}
	var reservation model.QuotaReservation
	if err := model.DB.First(&reservation, "id = ?", settlement.QuotaReservationID).Error; err != nil || reservation.CompletedAt == 0 {
		t.Fatalf("async hold was not completed: %+v err=%v", reservation, err)
	}
	return settlement
}
