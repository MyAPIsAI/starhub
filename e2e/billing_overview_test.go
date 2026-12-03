package main

import (
	"encoding/json"
	"fmt"
	"testing"

	"starhub/model"
)

func TestBillingOverviewRouteRequiresOwnerSession(t *testing.T) {
	env := setupRelayApp(t)
	const path = "/api/wallet/v2/overview"
	res := doRequest(env.base, "GET", path, "", nil)
	if res.Status != 401 {
		t.Fatalf("anonymous summary: %d %s", res.Status, res.Body)
	}
	res = doRequest(env.base, "GET", path, env.apiKey, nil)
	if res.Status != 401 {
		t.Fatalf("relay token summary: %d %s", res.Status, res.Body)
	}
	res = doRequest(env.base, "GET", path+fmt.Sprintf("?user_id=%d", env.rootID+1), env.session, nil)
	if res.Status != 403 {
		t.Fatalf("foreign summary: %d %s", res.Status, res.Body)
	}
	res = doRequest(env.base, "GET", path, env.session, nil)
	var body struct {
		Success bool                  `json:"success"`
		Data    model.BillingOverview `json:"data"`
	}
	if err := json.Unmarshal([]byte(res.Body), &body); err != nil || res.Status != 200 || !body.Success {
		t.Fatalf("owner summary: %d %s (%v)", res.Status, res.Body, err)
	}
	data := body.Data
	if data.Schema != "billing_overview_v1" || data.UserID != env.rootID || len(data.Series) != 30 || data.Series[29].Exact == nil || data.Credits != "0" || data.Spent != "0" || data.Latest != nil {
		t.Fatalf("unexpected initialized overview: %+v", data)
	}
}
