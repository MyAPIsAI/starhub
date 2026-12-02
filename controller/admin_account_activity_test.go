package controller

import (
	"net/url"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

func TestAdminAccountActivityIsolationAndProjection(t *testing.T) {
	newTestDB(t)
	a := newUser(t, "activity-a", common.RoleUser, 0)
	b := newUser(t, "activity-b", common.RoleUser, 0)
	key := mustToken(t, a.ID, 100)
	other := mustToken(t, b.ID, 100)
	if err := model.DB.Create(&[]model.Log{{UserID: a.ID, Model: "target-model", Status: 2, QuotaRemainderNano: 1}, {UserID: b.ID, Model: "foreign-model"}}).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&[]model.RechargeOrder{{UserID: a.ID, OrderNumber: "target-order", Amount: 9007199254740993, FundingSource: "simulation"}, {UserID: b.ID, OrderNumber: "foreign-order", Amount: 10}}).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&model.MoneyEntry{UserID: a.ID, Sequence: 1000, OperationID: "target-operation", Kind: "adjustment", AvailableDeltaNano: "1", SpentDeltaNano: "0", AvailableAfterNano: "1", ReservedDeltaNano: "0", ReservedAfterNano: "0", SpentAfterNano: "0", Reason: "target-ledger"}).Error; err != nil {
		t.Fatal(err)
	}
	sessionA := middleware.Sessions.CreateWithDevice(a.ID, time.Hour, "192.0.2.1", "target-device")
	sessionB := middleware.Sessions.CreateWithDevice(b.ID, time.Hour, "192.0.2.2", "foreign-device")
	t.Cleanup(func() { middleware.Sessions.Remove(sessionA); middleware.Sessions.Remove(sessionB) })
	for _, tab := range []string{"keys", "logs", "ledger", "orders", "sessions"} {
		rr := call(AdminAccountActivity, testRequest{target: "/api/user/" + itoa(a.ID) + "/activity?tab=" + tab, userID: b.ID, role: common.RoleRoot, path: map[string]string{"id": itoa(a.ID)}})
		var data struct {
			UserID      int64            `json:"user_id"`
			Tab         string           `json:"tab"`
			Total       int64            `json:"total"`
			Items       []map[string]any `json:"items"`
			Concurrency int64            `json:"concurrency_limit"`
			Editable    bool             `json:"concurrency_editable"`
		}
		decodeData(t, rr, &data)
		if data.UserID != a.ID || data.Tab != tab || data.Total < 1 || len(data.Items) == 0 || data.Concurrency != middleware.GetMaxConcurrent() || data.Editable {
			t.Fatalf("incorrect projection: %s", rr.Body.String())
		}
		for _, row := range data.Items {
			if row["user_id"] != float64(a.ID) {
				t.Fatalf("foreign row: %+v", row)
			}
		}
		for _, secret := range []string{key.PlaintextKey(), other.PlaintextKey(), "foreign-model", "foreign-device", "foreign-order", sessionA, sessionB, `"key":`, `"key_hash":`} {
			if strings.Contains(rr.Body.String(), secret) {
				t.Fatalf("unexpected secret or foreign data in %s", tab)
			}
		}
		if tab == "orders" && !strings.Contains(rr.Body.String(), `"amount_nano":"9007199254740993"`) {
			t.Fatal("order money lost precision")
		}
		if rr.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("activity may be cached")
		}
	}
	if rr := call(AdminAccountActivity, testRequest{target: "/?tab=keys&page=2", role: common.RoleRoot, path: map[string]string{"id": itoa(a.ID)}}); rr.Code != 200 || !strings.Contains(rr.Body.String(), `"items":[]`) {
		t.Fatal("empty page is invalid")
	}
}

func TestAdminAccountActivityFilters(t *testing.T) {
	newTestDB(t)
	a := newUser(t, "filter-a", common.RoleUser, 0)
	b := newUser(t, "filter-b", common.RoleUser, 0)
	const day int64 = 1795996800
	logs := []model.Log{
		{UserID: a.ID, TokenName: "literal%_!key", RequestID: "trace-first", Model: "Claude", ErrorCode: "quota_exceeded", Status: 2, CreatedAt: day, QuotaRemainderNano: 1},
		{UserID: a.ID, TokenName: "other-key", RequestID: "trace-end", Model: "Gemini", Status: 1, CreatedAt: day + 86399},
		{UserID: a.ID, TokenName: "other-key", Model: "Claude", Status: 1, CreatedAt: day + 86400},
		{UserID: b.ID, TokenName: "literal%_!key", Model: "Claude", ErrorCode: "quota_exceeded", Status: 2, CreatedAt: day},
	}
	if err := model.DB.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&[]model.RechargeOrder{{UserID: a.ID, OrderNumber: "order%_!target", Amount: 1, CreatedAt: day}, {UserID: b.ID, OrderNumber: "order%_!foreign", Amount: 1, CreatedAt: day}}).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&model.MoneyEntry{UserID: a.ID, Sequence: 1000, OperationID: "op%_!target", Kind: "adjustment", AvailableDeltaNano: "1", SpentDeltaNano: "0", AvailableAfterNano: "1", ReservedDeltaNano: "0", ReservedAfterNano: "0", SpentAfterNano: "0", CreatedAt: day}).Error; err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		query string
		total int
	}{
		{"tab=logs&from=2026-11-30&to=2026-11-30", 2},
		{"tab=logs&q=" + url.QueryEscape("literal%_!"), 1},
		{"tab=logs&q=CLAUDE&status=2", 1},
		{"tab=logs&q=quota_exceeded", 1},
		{"tab=logs&q=trace-end", 1},
		{"tab=logs&from=2026-12-01", 1},
		{"tab=logs&to=2026-11-29", 0},
		{"tab=logs&q=" + url.QueryEscape("' OR 1=1 --"), 0},
		{"tab=orders&reference=" + url.QueryEscape("%_!target"), 1},
		{"tab=orders&reference=foreign", 0},
		{"tab=ledger&reference=" + url.QueryEscape("op%_!target"), 1},
	} {
		rr := call(AdminAccountActivity, testRequest{target: "/?" + tc.query, role: common.RoleRoot, path: map[string]string{"id": itoa(a.ID)}})
		var data struct {
			Total int              `json:"total"`
			Items []map[string]any `json:"items"`
		}
		decodeData(t, rr, &data)
		if data.Total != tc.total || len(data.Items) != tc.total {
			t.Fatalf("%s: %s", tc.query, rr.Body.String())
		}
		for _, row := range data.Items {
			if row["user_id"] != float64(a.ID) {
				t.Fatal("foreign owner")
			}
		}
	}
	for _, q := range []string{"tab=logs&from=2026-02-30", "tab=logs&from=2026-12-02&to=2026-12-01", "tab=logs&status=4", "tab=keys&from=2026-11-30", "tab=ledger&q=abc", "tab=logs&q=" + strings.Repeat("x", 257)} {
		if rr := call(AdminAccountActivity, testRequest{target: "/?" + q, role: common.RoleRoot, path: map[string]string{"id": itoa(a.ID)}}); rr.Code != 400 {
			t.Fatalf("invalid filter admitted: %s", q)
		}
	}
}

func TestTerminateAdminAccountSession(t *testing.T) {
	newTestDB(t)
	a := newUser(t, "session-a", common.RoleUser, 0)
	b := newUser(t, "session-b", common.RoleUser, 0)
	token := middleware.Sessions.Create(a.ID, time.Hour)
	other := middleware.Sessions.Create(b.ID, time.Hour)
	t.Cleanup(func() { middleware.Sessions.Remove(token); middleware.Sessions.Remove(other) })
	id := middleware.Sessions.ListByUser(a.ID, token)[0].ManagementID
	if id == token || len(id) != 64 {
		t.Fatal("management id exposes credentials")
	}
	invoke := func(owner int64, role int, handle string) int {
		return call(TerminateAdminAccountSession, testRequest{method: "POST", target: "/", role: role, path: map[string]string{"id": itoa(owner), "session": handle}}).Code
	}
	for _, role := range []int{common.RoleAdmin, common.RoleFinance, common.RoleUser} {
		if invoke(a.ID, role, id) != 403 {
			t.Fatal("non-root revoked session")
		}
	}
	if invoke(b.ID, common.RoleRoot, id) != 404 || invoke(a.ID, common.RoleRoot, token) == 200 {
		t.Fatal("unscoped session revoke admitted")
	}
	if _, ok := middleware.Sessions.Get(token); !ok {
		t.Fatal("failed request revoked target")
	}
	if invoke(a.ID, common.RoleRoot, id) != 200 || invoke(a.ID, common.RoleRoot, id) != 404 {
		t.Fatal("revoke/replay incorrect")
	}
	if _, ok := middleware.Sessions.Get(token); ok {
		t.Fatal("target still authenticates")
	}
	if _, ok := middleware.Sessions.Get(other); !ok {
		t.Fatal("foreign session revoked")
	}
}

func TestAdminAccountActivityAccessAndValidation(t *testing.T) {
	newTestDB(t)
	user := newUser(t, "activity-access", common.RoleUser, 0)
	for _, role := range []int{common.RoleUser, common.RoleFinance} {
		if rr := call(AdminAccountActivity, testRequest{target: "/?tab=keys", role: role, path: map[string]string{"id": itoa(user.ID)}}); rr.Code != 403 {
			t.Fatalf("role %d admitted", role)
		}
	}
	for _, tab := range []string{"ledger", "sessions"} {
		if rr := call(AdminAccountActivity, testRequest{target: "/?tab=" + tab, role: common.RoleAdmin, path: map[string]string{"id": itoa(user.ID)}}); rr.Code != 403 {
			t.Fatal("non-root privileged read admitted")
		}
	}
	for _, query := range []string{"tab=unknown", "page=0", "page=1000001", "page=nope"} {
		if rr := call(AdminAccountActivity, testRequest{target: "/?" + query, role: common.RoleRoot, path: map[string]string{"id": itoa(user.ID)}}); rr.Code != 400 {
			t.Fatalf("query admitted: %s", query)
		}
	}
	if rr := call(AdminAccountActivity, testRequest{target: "/", role: common.RoleRoot, path: map[string]string{"id": "999999999"}}); rr.Code != 404 {
		t.Fatal("missing account admitted")
	}
}
