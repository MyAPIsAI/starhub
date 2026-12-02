package controller

import (
	"net/http"
	"testing"
	"time"

	"starhub/common"
	"starhub/model"
)

func TestAuditLogFiltersPermissionsAndValidation(t *testing.T) {
	newTestDB(t)
	for _, row := range []model.AuditLog{
		{UserID: 1, Username: "recorded-root", Method: "PUT", Path: "/api/option/upstream", CreatedAt: time.Now().Unix()},
		{UserID: 2, Username: "former-admin", Method: "DELETE", Path: "/api/channel/1", CreatedAt: time.Now().Add(-48 * time.Hour).Unix()},
	} {
		if err := model.InsertAuditLog(&row); err != nil {
			t.Fatal(err)
		}
	}
	for _, handler := range []http.HandlerFunc{ListAuditLogs, AuditFilterOptions} {
		for _, role := range []int{0, 1, 5, 99, 101} {
			expectStatus(t, call(handler, testRequest{target: "/api/audit", role: role}), 403)
		}
	}
	for _, target := range []string{"/api/audit?days=2", "/api/audit?p=9223372036854775807"} {
		expectStatus(t, call(ListAuditLogs, testRequest{target: target, role: common.RoleAdmin}), 400)
	}
	for _, test := range []struct {
		target string
		total  int64
	}{
		{"/api/audit?days=1", 1},
		{"/api/audit?actor=former-admin&method=DELETE&days=7&q=CHANNEL", 1},
		{"/api/audit?actor=former-admin&days=1", 0},
	} {
		rr := call(ListAuditLogs, testRequest{target: test.target, role: common.RoleAdmin})
		expectStatus(t, rr, 200)
		var page struct {
			Items []model.AuditLog `json:"items"`
			Total int64            `json:"total"`
		}
		decodeData(t, rr, &page)
		if page.Total != test.total || int64(len(page.Items)) != test.total {
			t.Fatalf("incorrect page: %+v", page)
		}
		if rr.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("audit response may be publicly cached")
		}
	}
	rr := call(AuditFilterOptions, testRequest{target: "/api/audit/options", role: common.RoleRoot})
	expectStatus(t, rr, 200)
	var options model.AuditFilterOptions
	decodeData(t, rr, &options)
	if len(options.Actors) != 2 || len(options.Methods) != 2 {
		t.Fatalf("missing recorded identities: %+v", options)
	}
}
