package router

import (
	"errors"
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

func TestSessionRejectionsKeepSafeAuthenticationReasons(t *testing.T) {
	for _, mode := range []string{"anonymous", "invalid-session", "generation", "account-header", "account-mismatch", "storage", "staff"} {
		t.Run(mode, func(t *testing.T) {
			f := newPlaygroundFixture(t)
			session, code, status, actor := f.session, "login_required", 401, int64(0)
			expected := ""
			switch mode {
			case "anonymous":
				session = ""
			case "invalid-session":
				session = "invalid-fixture"
			case "generation":
				model.DB.Model(&model.User{}).Where("id = ?", f.user.ID).UpdateColumn("deactivation_version", gorm.Expr("deactivation_version + 1"))
				code = "session_security_changed"
			case "account-header":
				code, status, actor, expected = "expected_account_invalid", 400, f.user.ID, "invalid"
			case "account-mismatch":
				code, status, actor, expected = "session_account_mismatch", 409, f.user.ID, "999999"
			case "storage":
				code = "user_lookup_failed"
				model.DB.Callback().Query().Before("gorm:query").Register("test:session-lookup", func(tx *gorm.DB) {
					if tx.Statement.Table == "users" {
						tx.AddError(errors.New("private account storage detail"))
					}
				})
				t.Cleanup(func() { model.DB.Callback().Query().Remove("test:session-lookup") })
			case "staff":
				t.Setenv("STARHUB_ENV", "production")
				t.Setenv("STARHUB_STAFF_SECURITY_ENFORCED", "true")
				f.user.Role = common.RoleRoot
				model.DB.Model(&model.User{}).Where("id = ?", f.user.ID).UpdateColumn("role", f.user.Role)
				session = middleware.Sessions.CreateConfirmed(f.user, time.Hour, "", "fixture")
				t.Cleanup(func() { middleware.Sessions.Remove(session) })
				code, status, actor = "staff_security_required", 403, f.user.ID
			}
			r := httptest.NewRequest("POST", "http://example.test"+f.path("chat/completions"), strings.NewReader(playgroundChatBody))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Origin", "http://example.test")
			if session != "" {
				r.AddCookie(&http.Cookie{Name: "session", Value: session})
			}
			if expected != "" {
				r.Header.Set("X-StarHub-Expected-User-ID", expected)
			}
			w := httptest.NewRecorder()
			f.handler.ServeHTTP(w, r)
			if mode == "storage" {
				model.DB.Callback().Query().Remove("test:session-lookup")
			}
			var entry model.Log
			if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
				t.Fatal(err)
			}
			if w.Code != status || entry.ErrorCode != code || entry.FailureStage != "authentication" || entry.UserID != actor || entry.TokenID != 0 || entry.Quota != 0 || entry.UpstreamAttempts != 0 || f.hits.Load() != 0 || strings.Contains(entry.ErrorMessage, "private") {
				t.Fatalf("unsafe authentication diagnosis: http=%d entry=%+v", w.Code, entry)
			}
		})
	}
}
