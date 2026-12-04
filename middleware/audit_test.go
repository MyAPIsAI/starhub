package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"starhub/common"
	"starhub/model"
)

func TestAuditRecordsManagementWritesWithActor(t *testing.T) {
	setupAutoRoutingDB(t)

	actor := createSessionTestUser(t, "audit-actor", common.RoleAdmin)
	token := Sessions.CreateConfirmed(actor, time.Hour, "10.1.2.3", "AuditUA")
	t.Cleanup(func() { Sessions.Remove(token) })

	handler := Audit(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
	}))

	req := httptest.NewRequest(http.MethodPost, "/api/channel", nil)
	req.RemoteAddr = "10.1.2.3:4567"
	req.AddCookie(&http.Cookie{Name: "session", Value: token})
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201", rr.Code)
	}

	var entries []model.AuditLog
	if err := model.DB.Where("path = ?", "/api/channel").Find(&entries).Error; err != nil {
		t.Fatalf("querying audit logs failed: %v", err)
	}
	if len(entries) != 1 {
		t.Fatalf("len(entries) = %d, want 1", len(entries))
	}
	e := entries[0]
	if e.UserID != actor.ID || e.Username != actor.Username || e.ActorRole != actor.Role {
		t.Fatalf("unexpected actor metadata: %+v", e)
	}
	if e.Method != http.MethodPost || e.Status != http.StatusCreated || e.IP != "10.1.2.3" {
		t.Fatalf("unexpected request metadata: %+v", e)
	}
}

func TestAuditSkipsGetAndRelayPaths(t *testing.T) {
	setupAutoRoutingDB(t)

	handler := Audit(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// Read-only GET on /api must not be audited.
	getReq := httptest.NewRequest(http.MethodGet, "/api/channel", nil)
	getRR := httptest.NewRecorder()
	handler.ServeHTTP(getRR, getReq)

	// Relay POST outside /api must not be audited.
	relayReq := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	relayRR := httptest.NewRecorder()
	handler.ServeHTTP(relayRR, relayReq)

	var count int64
	if err := model.DB.Model(&model.AuditLog{}).Count(&count).Error; err != nil {
		t.Fatalf("counting audit logs failed: %v", err)
	}
	if count != 0 {
		t.Fatalf("audit log count = %d, want 0", count)
	}
}
