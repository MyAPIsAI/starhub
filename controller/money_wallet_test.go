package controller

import (
	"fmt"
	"strings"
	"testing"

	"starhub/common"
	"starhub/model"
)

func TestCanonicalWalletUsesSpendableQuotaAndNeverPromotesSimulation(t *testing.T) {
	newTestDB(t)
	u := newUser(t, "canonical-wallet", common.RoleUser, 0)
	if err := model.DB.Create(&model.Wallet{UserID: u.ID, Balance: 9000000000}).Error; err != nil {
		t.Fatal(err)
	}
	var wallet map[string]any
	w := call(MoneyWallet, testRequest{target: "/api/wallet/v2", userID: u.ID, role: u.Role})
	decodeData(t, w, &wallet)
	if wallet["balance_nano"] != "0" || wallet["simulation_conversion_available"] != false || wallet["api_quota_linked"] != true || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
		t.Fatalf("simulation promoted: %+v", wallet)
	}
	other := newUser(t, "foreign-money", common.RoleUser, 0)
	w = call(MoneyLedger, testRequest{target: fmt.Sprintf("/api/ledger/v2?user_id=%d", other.ID), userID: u.ID, role: u.Role})
	if w.Code != 403 {
		t.Fatal("foreign money ledger exposed")
	}
}

func TestBillingOverviewHTTPIsOwnerScopedAndPrivate(t *testing.T) {
	newTestDB(t)
	for _, role := range []int{common.RoleUser, common.RoleRoot} {
		u := newUser(t, fmt.Sprintf("overview-%d", role), role, 1)
		w := call(MoneyBillingOverview, testRequest{target: "/api/wallet/v2/overview", userID: u.ID, role: role})
		var result model.BillingOverview
		decodeData(t, w, &result)
		if w.Code != 200 || result.UserID != u.ID || result.Schema != "billing_overview_v1" || len(result.Series) != 30 || result.Credits != "0" || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
			t.Fatalf("overview owner/simulation/cache changed: %+v", result)
		}
		w = call(MoneyBillingOverview, testRequest{target: "/api/wallet/v2/overview?user_id=999999", userID: u.ID, role: role})
		expectStatus(t, w, 403)
	}
}

func TestMoneyAdjustmentHTTPGuardsOwnerPayloadAndRole(t *testing.T) {
	newTestDB(t)
	root := newUser(t, "wallet-admin", common.RoleRoot, 0)
	u := newUser(t, "wallet-recipient", common.RoleUser, 0)
	body := fmt.Sprintf(`{"schema":"money_adjustment_v2","expected_actor_id":%d,"user_id":%d,"operation_id":"http-grant","amount_nano":"1","expected_available_nano":"0","reason":"Verified admin funding"}`, root.ID, u.ID)
	for _, sample := range []struct {
		uid  int64
		role int
		body string
		want int
	}{{u.ID, u.Role, body, 403}, {root.ID, root.Role, strings.Replace(body, fmt.Sprintf(`"expected_actor_id":%d`, root.ID), `"expected_actor_id":999`, 1), 409}, {root.ID, root.Role, strings.TrimSuffix(body, "}") + `,"funding_source":"verified"}`, 400}, {root.ID, root.Role, body, 200}, {root.ID, root.Role, body, 200}} {
		w := call(MoneyAdjust, testRequest{method: "POST", target: "/api/wallet/adjustments", userID: sample.uid, role: sample.role, body: sample.body})
		if w.Code != sample.want {
			t.Fatalf("money request status=%d want=%d", w.Code, sample.want)
		}
	}
	if err := model.VerifyMoneyLedger(u.ID); err != nil {
		t.Fatal(err)
	}
}

func TestMoneyReconciliationReportsNanoProjectionDriftAsConflict(t *testing.T) {
	newTestDB(t)
	root := newUser(t, "root-reconcile", common.RoleRoot, 0)
	user := newUser(t, "reconcile-user", common.RoleUser, 1)
	if _, err := model.ReadMoneyAccount(user.ID); err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Model(&model.User{}).Where("id = ?", user.ID).Update("quota_remainder_nano", 1).Error; err != nil {
		t.Fatal(err)
	}
	w := call(MoneyReconciliation, testRequest{method: "GET", target: "/api/wallet/reconciliation?user_id=" + itoa(user.ID), userID: root.ID, role: root.Role})
	expectStatus(t, w, 409)
}

func TestMoneyLedgerCrossAccountRequiresRootAndPreservesOwner(t *testing.T) {
	newTestDB(t)
	root := newUser(t, "ledger-root", common.RoleRoot, 0)
	admin := newUser(t, "ledger-admin", common.RoleAdmin, 0)
	owner := newUser(t, "ledger-owner", common.RoleUser, 0)
	for _, actor := range []*model.User{root, admin, owner} {
		w := call(MoneyLedger, testRequest{target: fmt.Sprintf("/api/ledger/v2?user_id=%d&log_id=1", owner.ID), userID: actor.ID, role: actor.Role})
		if actor.ID == admin.ID {
			expectStatus(t, w, 403)
			continue
		}
		expectStatus(t, w, 200)
		var result struct {
			UserID int64 `json:"user_id"`
		}
		decodeData(t, w, &result)
		if result.UserID != owner.ID {
			t.Fatal("ledger owner changed to the viewer")
		}
	}
}
