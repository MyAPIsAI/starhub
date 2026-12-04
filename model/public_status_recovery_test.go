package model

import (
	"testing"
	"time"

	"starhub/setting"
)

func TestPublicStatusSeparatesCompletedResponseFromRecoveredBillingFailure(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	ch := addChannel(t, "public", "default", "response-model", 0, 1, 1)
	now := time.Now().UTC()
	duration, first := int64(150), int64(100)
	for _, row := range []Log{
		{ChannelID: ch.ID, Model: "response-model", Status: 2, HTTPStatus: 200, FailureStage: "billing", ErrorCode: "settlement_failed", ResponseCompleted: true, TimingVersion: 1, ResponseDurationMS: &duration, FirstContentMS: &first, RequestMode: "stream", CreatedAt: now.Unix()},
		{ChannelID: ch.ID, Model: "response-model", Status: 2, HTTPStatus: 200, FailureStage: "billing", ErrorCode: "settlement_failed", CreatedAt: now.Unix()},
		{ChannelID: ch.ID, Model: "response-model", Status: 2, HTTPStatus: 502, FailureStage: "response", CreatedAt: now.Add(-time.Hour).Unix()},
	} {
		if err := DB.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	view, scope, err := readPublicStatusCatalog(t.Context(), now)
	if err != nil {
		t.Fatal(err)
	}
	if err := populatePublicStatusMetrics(t.Context(), view, scope); err != nil {
		t.Fatal(err)
	}
	m := view.Models[0]
	if m.State != "operational" || m.Recent.TotalRequests != 2 || m.Recent.SuccessCount != 1 || m.Recent15.FailedCount != 0 || m.Recent.TimingScope != "request_v1" || *m.Recent.AvgDurationMS != 150 {
		t.Fatalf("response and billing failures conflated: %+v", m)
	}
	view, scope, _ = readPublicStatusCatalog(t.Context(), now.Add(16*time.Minute))
	if err := populatePublicStatusMetrics(t.Context(), view, scope); err != nil {
		t.Fatal(err)
	}
	if view.Models[0].State != "unknown" || view.Models[0].Recent.FailedCount != 1 {
		t.Fatal("absence of fresh samples was treated as recovered health", view.Models[0])
	}
}
