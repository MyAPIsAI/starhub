package model

import (
	"testing"
	"time"

	"starhub/internal/upstream"
)

func TestRequestLimitSummaryDistinguishesAdmissionAndUpstreamAttempts(t *testing.T) {
	newTestDB(t)
	for _, row := range []Log{
		{RequestID: "rejected", UserID: 1, Status: 2, HTTPStatus: 429, ErrorCode: "account_concurrency_exceeded", AdmissionRejected: true, RequestObserved: true},
		{RequestID: "retried", UserID: 1, Status: 1, HTTPStatus: 200, Model: "test-model", UpstreamAttempts: 2, RequestObserved: true},
		{RequestID: "foreign", UserID: 2, Status: 2, HTTPStatus: 429, ErrorCode: "platform_concurrency_exceeded", AdmissionRejected: true, RequestObserved: true},
	} {
		if err := DB.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"retried", "foreign"} {
		if err := DB.Create(&upstream.Event{ID: id, RequestID: id, Kind: "attempt", Sent: true, Status: 429}).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := DB.Create(&EventAuditRequest{RequestID: "lost", StartedAt: time.Now().Add(-time.Hour).Unix()}).Error; err != nil {
		t.Fatal(err)
	}
	_, total, summary, err := ListFilteredLogs(t.Context(), LogFilters{UserID: 1}, 1, 20)
	if err != nil || total != 2 || summary.Client429Count != 1 || summary.AccountConcurrencyRejected != 1 || summary.ReplicaConcurrencyRejected != 0 || summary.Upstream429Attempts != 1 || summary.RetriedSuccessRequests != 1 || summary.UnloggedRequests != nil {
		t.Fatalf("incorrect or unscoped summary: %+v %v", summary, err)
	}
	_, _, all, err := ListFilteredLogs(t.Context(), LogFilters{}, 1, 20)
	if err != nil || all.UnloggedRequests == nil || *all.UnloggedRequests != 1 {
		t.Fatal(all, err)
	}
	_, total, _, err = ListFilteredLogs(t.Context(), LogFilters{UserID: 1, Admission: "rejected", HTTPStatus: 429}, 1, 20)
	if err != nil || total != 1 {
		t.Fatal("unparsed model admission rejection was hidden", total, err)
	}
}
