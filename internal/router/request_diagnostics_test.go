package router

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

func TestRequestDiagnosticsSurviveProtocolEncoding(t *testing.T) {
	f := newPlaygroundFixture(t)
	for _, tc := range []struct{ path, body, code, stage string }{
		{"/v1/chat/completions", "{", "invalid_json", "validation"},
		{"/v1/messages", `{}`, "model_required", "validation"},
		{"/v1beta/models/playground-model:streamGenerateContent", `{}`, "unsupported_stream_format", "validation"},
	} {
		t.Run(tc.code+tc.path, func(t *testing.T) {
			r := httptest.NewRequest("POST", tc.path, strings.NewReader(tc.body))
			r.Header.Set("Authorization", "Bearer "+f.token.PlaintextKey())
			r.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			f.handler.ServeHTTP(w, r)
			if w.Code != 400 {
				t.Fatalf("response: %d %s", w.Code, w.Body)
			}
			var entry model.Log
			if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
				t.Fatal(err)
			}
			if entry.ErrorCode != tc.code || entry.FailureStage != tc.stage || entry.UpstreamAttempts != 0 || entry.Quota != 0 || strings.HasPrefix(entry.ErrorMessage, "Request did not complete.") {
				t.Fatalf("diagnostics: %+v", entry)
			}
			if strings.HasPrefix(tc.path, "/v1beta/") && !strings.Contains(w.Body.String(), `"code":400`) {
				t.Fatalf("Gemini wire format changed: %s", w.Body)
			}
		})
	}
	model.UpdateTokenFields(f.token.ID, map[string]any{"status": 2})
	w := f.call("POST", f.path("chat/completions"), playgroundChatBody, f.session)
	var entry model.Log
	if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
		t.Fatal(err)
	}
	if w.Code != 403 || entry.ErrorCode != "key_unavailable" || f.hits.Load() != 0 {
		t.Fatalf("Playground diagnostics: %d %+v", w.Code, entry)
	}
}

func TestEarlyQuotaExhaustionDoesNotInventReservationEvidence(t *testing.T) {
	f := newPlaygroundFixture(t)
	if err := model.DB.Model(&model.Token{}).Where("id = ?", f.token.ID).UpdateColumn("remain_quota", 0).Error; err != nil {
		t.Fatal(err)
	}
	w := f.call("POST", f.path("chat/completions"), playgroundChatBody, f.session)
	var entry model.Log
	if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
		t.Fatal(err)
	}
	if w.Code != 403 || entry.ErrorCode != "token_quota_exhausted" || entry.FailureStage != "authentication" || entry.AdmissionEvidence != nil || !strings.Contains(entry.ErrorMessage, "budget was not calculated") || f.hits.Load() != 0 || entry.Quota != 0 {
		t.Fatalf("invented early quota evidence: http=%d log=%+v", w.Code, entry)
	}
}

func TestAdmissionEvidenceIsHistoricalAndOwnerScoped(t *testing.T) {
	f := newPlaygroundFixture(t)
	hold := common.NewNanoReservationID()
	if err := model.ReserveQuota(f.user.ID, f.token.ID, false, 1999999999, hold); err != nil {
		t.Fatal(err)
	}
	w := f.call("POST", f.path("chat/completions"), playgroundChatBody, f.session)
	var entry model.Log
	if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
		t.Fatal(err)
	}
	if w.Code != 402 || entry.ErrorCode != "insufficient_balance" || entry.AdmissionEvidence == nil || entry.AdmissionEvidence.AvailableNano != "1" || entry.AdmissionEvidence.ReservedNano != "1999999999" || f.hits.Load() != 0 {
		t.Fatalf("missing reservation snapshot: %d %+v", w.Code, entry)
	}
	if err := model.ReleaseQuota(f.user.ID, f.token.ID, false, 1999999999, hold); err != nil {
		t.Fatal(err)
	}
	own := f.call("GET", "/api/log?scope=mine", "", f.session)
	if own.Code != 200 || !strings.Contains(own.Body.String(), `"admission_evidence"`) || !strings.Contains(own.Body.String(), `"available_nano":"1"`) {
		t.Fatalf("historical evidence missing: %d %s", own.Code, own.Body)
	}
	other := &model.User{Username: "admission-other", Password: f.user.Password, Role: 1, Status: 1, Group: "default", AffCode: common.GenerateAffCode()}
	if err := model.CreateUser(other); err != nil {
		t.Fatal(err)
	}
	session := middleware.Sessions.CreateConfirmed(other, time.Hour, "", "fixture")
	defer middleware.Sessions.Remove(session)
	foreign := f.call("GET", "/api/log?scope=mine", "", session)
	if foreign.Code != 200 || strings.Contains(foreign.Body.String(), `"admission_evidence"`) {
		t.Fatalf("another account read reservation amounts: %d %s", foreign.Code, foreign.Body)
	}
	if err := model.VerifyMoneyLedger(f.user.ID); err != nil {
		t.Fatal(err)
	}
}

func TestPlaygroundStorageFailureDoesNotBecomeNotFound(t *testing.T) {
	f := newPlaygroundFixture(t)
	const callback = "test:playground-token-lookup"
	if err := model.DB.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "tokens" {
			tx.AddError(errors.New("private database failure with fixture credentials"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { model.DB.Callback().Query().Remove(callback) })
	w := f.call("POST", f.path("chat/completions"), playgroundChatBody, f.session)
	var entry model.Log
	if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
		t.Fatal(err)
	}
	if w.Code != 503 || entry.ErrorCode != "token_lookup_failed" || entry.UserID != f.user.ID || entry.TokenID != 0 || entry.UpstreamAttempts != 0 || entry.Quota != 0 || f.hits.Load() != 0 {
		t.Fatalf("storage failure: %d %+v", w.Code, entry)
	}
	if strings.Contains(entry.ErrorMessage+w.Body.String(), "private database") {
		t.Fatal("storage diagnostics disclosed internal details")
	}
}

func TestPlaygroundRejectedCallsRetainOnlyAuthenticatedOwnership(t *testing.T) {
	f := newPlaygroundFixture(t)
	model.UpdateTokenFields(f.token.ID, map[string]any{"status": 2})
	other := &model.User{Username: "private-owner", Password: f.user.Password, Role: 1, Status: 1, Group: "default", AffCode: common.GenerateAffCode()}
	if err := model.CreateUser(other); err != nil {
		t.Fatal(err)
	}
	foreign := &model.Token{UserID: other.ID, Name: "private-key-name", Status: 1, RemainQuota: 1000, ExpiredTime: -1}
	if err := model.InsertToken(foreign); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, path, session, expectedOwner string
		status                             int
		userID, tokenID                    int64
	}{
		{"disabled", f.path("chat/completions"), f.session, "", 403, f.user.ID, f.token.ID},
		{"foreign", fmt.Sprintf("/api/playground/%d/chat/completions", foreign.ID), f.session, "", 404, f.user.ID, 0},
		{"missing", "/api/playground/999999/chat/completions", f.session, "", 404, f.user.ID, 0},
		{"anonymous", f.path("chat/completions"), "", "", 401, 0, 0},
		{"invalid-session", f.path("chat/completions"), "invalid", "", 401, 0, 0},
		{"owner-guard", f.path("chat/completions"), f.session, fmt.Sprint(other.ID), 409, f.user.ID, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "http://example.test"+tc.path, strings.NewReader(playgroundChatBody))
			r.Header.Set("Origin", "http://example.test")
			r.Header.Set("Content-Type", "application/json")
			if tc.session != "" {
				r.AddCookie(&http.Cookie{Name: "session", Value: tc.session})
			}
			if tc.expectedOwner != "" {
				r.Header.Set("X-StarHub-Expected-User-ID", tc.expectedOwner)
			}
			w := httptest.NewRecorder()
			f.handler.ServeHTTP(w, r)
			var entry model.Log
			if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
				t.Fatal(err)
			}
			if w.Code != tc.status || entry.UserID != tc.userID || entry.TokenID != tc.tokenID || entry.UpstreamAttempts != 0 || entry.Quota != 0 {
				t.Fatalf("ownership: %d %+v", w.Code, entry)
			}
			if strings.Contains(entry.TokenName+entry.ErrorMessage+w.Body.String(), foreign.Name) {
				t.Fatal("foreign key identity disclosed")
			}
		})
	}
	if f.hits.Load() != 0 {
		t.Fatal("rejected request reached upstream")
	}
}
