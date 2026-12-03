package main

import (
	"testing"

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
