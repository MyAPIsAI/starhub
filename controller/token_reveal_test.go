package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

func TestTokenRevealUsesOwnerSessionWithoutPasswordAndAuditsReads(t *testing.T) {
	newTestDB(t)
	u := newUser(t, "reveal-owner", common.RoleUser, 0)
	token := mustToken(t, u.ID, 100)
	session := middleware.Sessions.CreateConfirmed(u, time.Hour, "", "fixture")
	otherSession := middleware.Sessions.CreateConfirmed(u, time.Hour, "", "fixture")
	t.Cleanup(func() { middleware.Sessions.Remove(session); middleware.Sessions.Remove(otherSession) })
	mux := http.NewServeMux()
	mux.Handle("POST /api/token/{id}/reveal", middleware.UserAuth(http.HandlerFunc(RevealToken)))
	request := func(cookie, action, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", fmt.Sprintf("/api/token/%d/%s", token.ID, action), strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: "session", Value: cookie})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	ownerBody := fmt.Sprintf(`{"expected_user_id":%d}`, u.ID)
	if w := request("", "reveal", ownerBody); w.Code != 401 {
		t.Fatalf("anonymous read: %d", w.Code)
	}
	if w := request(otherSession, "reveal", ownerBody); w.Code != 200 {
		t.Fatalf("another owner session required a password: %d %s", w.Code, w.Body)
	}
	expiredAt := time.Now().Add(-time.Hour).Unix()
	for _, state := range []struct {
		status    int
		expiresAt int64
	}{
		{common.StatusEnabled, -1},
		{common.StatusDisabled, -1},
		{common.StatusEnabled, expiredAt},
		{common.StatusDisabled, expiredAt},
	} {
		if err := model.UpdateTokenFields(token.ID, map[string]any{"status": state.status, "expired_time": state.expiresAt}); err != nil {
			t.Fatal(err)
		}
		w := request(session, "reveal", ownerBody)
		var data struct {
			Key     string `json:"key"`
			Expires int64  `json:"expires_at"`
		}
		decodeData(t, w, &data)
		if w.Code != 200 || data.Key != token.PlaintextKey() || data.Expires <= time.Now().UnixMilli() || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("authenticated read with key status %d and expiration %d: HTTP %d", state.status, state.expiresAt, w.Code)
		}
	}
	var audits []model.AuditLog
	model.DB.Find(&audits)
	raw, _ := json.Marshal(audits)
	if len(audits) != 5 || strings.Contains(string(raw), token.PlaintextKey()) || strings.Contains(string(raw), "secret") {
		t.Fatal("missing or sensitive reveal audit")
	}
	model.DB.Model(&model.User{}).Where("id = ?", u.ID).Update("deactivation_version", 1)
	if w := request(session, "reveal", ownerBody); w.Code != 401 {
		t.Fatal("revoked session retained access")
	}
	middleware.Sessions.Remove(session)
	if w := request(session, "reveal", ownerBody); w.Code != 401 {
		t.Fatal("logout retained access")
	}
}

func TestTokenRevealRejectsForeignAndCorruptCredentials(t *testing.T) {
	newTestDB(t)
	u := newUser(t, "reveal-fences", common.RoleUser, 0)
	token := mustToken(t, u.ID, 1)
	session := middleware.Sessions.CreateConfirmed(u, time.Hour, "", "fixture")
	t.Cleanup(func() { middleware.Sessions.Remove(session) })
	read := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/api/token/1/reveal", strings.NewReader(fmt.Sprintf(`{"expected_user_id":%d}`, u.ID)))
		r.SetPathValue("id", itoa(token.ID))
		r.AddCookie(&http.Cookie{Name: "session", Value: session})
		w := httptest.NewRecorder()
		middleware.UserAuth(http.HandlerFunc(RevealToken)).ServeHTTP(w, r)
		return w
	}
	other := newUser(t, "reveal-other", common.RoleUser, 0)
	if err := model.UpdateTokenFields(token.ID, map[string]any{
		"user_id": other.ID, "status": common.StatusDisabled, "expired_time": time.Now().Add(-time.Hour).Unix(),
	}); err != nil {
		t.Fatal(err)
	}
	if w := read(); w.Code != 404 {
		t.Fatal("another owner's key revealed")
	}
	if err := model.UpdateTokenFields(token.ID, map[string]any{"user_id": u.ID, "key": "enc:broken"}); err != nil {
		t.Fatal(err)
	}
	w := read()
	if w.Code != 500 || strings.Contains(w.Body.String(), "enc:") {
		t.Fatal("decryption failure exposed stored material")
	}
}
