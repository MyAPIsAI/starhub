package controller

import (
	"starhub/common"
	"starhub/model"
	"starhub/relay"
	"strings"
	"testing"
)

func TestRoutingDiagnosticsAreRestrictedWithoutLosingActualModel(t *testing.T) {
	newTestDB(t)
	u := newUser(t, "trace-user", common.RoleUser, 0)
	raw := model.EncodeRoutingTrace([]model.RoutingTraceAttempt{{AttemptID: "attempt-marker", ChannelID: "9", Model: "actual", ResourceID: "private-resource-marker", SnapshotVersion: "private-snapshot-marker", Selection: "scored_instance"}})
	if err := model.InsertLog(&model.Log{UserID: u.ID, ChannelID: 9, Model: "actual", Status: 1, RoutingEvidence: raw, UsedChannels: "9", UpstreamRequestID: "private-provider-marker"}); err != nil {
		t.Fatal(err)
	}
	for _, role := range []int{common.RoleUser, common.RoleAdmin} {
		w := call(ListLogs, testRequest{target: "/api/log", userID: u.ID, role: role})
		expectStatus(t, w, 200)
		body := w.Body.String()
		if role == common.RoleUser {
			for _, private := range []string{"private-resource-marker", "private-snapshot-marker", "private-provider-marker"} {
				if strings.Contains(body, private) {
					t.Fatalf("customer received %s", private)
				}
			}
			var page struct {
				Items []struct {
					ActualModel string `json:"actual_model"`
				} `json:"items"`
			}
			decodeData(t, w, &page)
			if len(page.Items) != 1 || page.Items[0].ActualModel != "actual" {
				t.Fatalf("redaction lost the actual public model: %s", body)
			}
		} else if !strings.Contains(body, "private-resource-marker") || !strings.Contains(body, "routing_trace_v1") {
			t.Fatal("administrator diagnostics were not projected")
		}
	}
}

func TestLogProjectionIncludesFrozenBillingAndExactMoney(t *testing.T) {
	newTestDB(t)
	u := newUser(t, "billing-projection", common.RoleUser, 0)
	p := &relay.PriceData{ModelName: "frozen", PriceVersion: 7, AmountUnit: common.MoneyUnitNano, ModelRatio: 2, CompletionRatio: 4, GroupRatio: 1, OtherRatio: 1, UsingGroup: "billing-group"}
	raw, err := relay.EncodeTokenBillingEvidence(p, &relay.Usage{PromptTokens: 7, CompletionTokens: 3})
	if err != nil {
		t.Fatal(err)
	}
	entry := &model.Log{UserID: u.ID, ChannelID: 8, Model: p.ModelName, PriceVersion: 7, AmountUnit: p.AmountUnit, BillingEvidence: raw, PromptTokens: 7, CompletionTokens: 3, QuotaRemainderNano: 1, Status: 1}
	if err := model.InsertLog(entry); err != nil {
		t.Fatal(err)
	}
	w := call(ListLogs, testRequest{target: "/api/log", userID: u.ID, role: u.Role})
	var page struct {
		Items []struct {
			Billing   relay.BillingDisplay `json:"billing_details"`
			QuotaNano string               `json:"quota_nano"`
		} `json:"items"`
	}
	decodeData(t, w, &page)
	if len(page.Items) != 1 || !page.Items[0].Billing.Available || page.Items[0].Billing.Group != "billing-group" || page.Items[0].Billing.Rates["output"] != "8" || page.Items[0].QuotaNano != "1" {
		t.Fatalf("wire projection: %+v", page)
	}
}
