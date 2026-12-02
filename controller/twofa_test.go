package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pquerna/otp/totp"
	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

func generateTOTPForTest(t *testing.T, secret string) string {
	t.Helper()
	code, err := totp.GenerateCode(secret, time.Now())
	if err != nil {
		t.Fatalf("totp.GenerateCode failed: %v", err)
	}
	return code
}

func findCookie(rr *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, c := range rr.Result().Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

func TestTwoFAEnrollmentAndLoginFlow(t *testing.T) {
	newTestDB(t)
	middleware.ResetLoginLockout()
	t.Cleanup(middleware.ResetLoginLockout)

	user := newUser(t, "alice2fa", common.RoleUser, 1000)

	// 1. Setup2FA rejects wrong password.
	rr := call(Setup2FA, testRequest{
		method: http.MethodPost,
		target: "/api/user/2fa/setup",
		body:   `{"password":"wrong"}`,
		userID: user.ID,
		role:   user.Role,
	})
	expectError(t, rr, http.StatusForbidden, "password verification failed")

	// 2. Setup2FA with valid password returns secret and qr_uri.
	rr = call(Setup2FA, testRequest{
		method: http.MethodPost,
		target: "/api/user/2fa/setup",
		body:   `{"password":"secret"}`,
		userID: user.ID,
		role:   user.Role,
	})
	var setupResp struct {
		Secret string `json:"secret"`
		QRURI  string `json:"qr_uri"`
		Issuer string `json:"issuer"`
	}
	decodeData(t, rr, &setupResp)
	if setupResp.Secret == "" || !strings.HasPrefix(setupResp.QRURI, "otpauth://totp/") || setupResp.Issuer != "StarHub" {
		t.Fatalf("unexpected setup response: %+v", setupResp)
	}

	// 3. Status before enabling reports enabled=false.
	rr = call(Get2FAStatus, testRequest{
		method: http.MethodGet,
		target: "/api/user/2fa/status",
		userID: user.ID,
		role:   user.Role,
	})
	var statusResp struct {
		Enabled bool `json:"enabled"`
		CanSkip bool `json:"can_skip"`
	}
	decodeData(t, rr, &statusResp)
	if statusResp.Enabled || statusResp.CanSkip {
		t.Fatalf("unexpected status before enable: %+v", statusResp)
	}

	// 4. Enable2FA with invalid code fails, valid code succeeds and returns backup codes.
	rr = call(Enable2FA, testRequest{
		method: http.MethodPost,
		target: "/api/user/2fa/enable",
		body:   `{"code":"000000"}`,
		userID: user.ID,
		role:   user.Role,
	})
	expectStatus(t, rr, http.StatusBadRequest)

	validCode := generateTOTPForTest(t, setupResp.Secret)
	rr = call(Enable2FA, testRequest{
		method: http.MethodPost,
		target: "/api/user/2fa/enable",
		body:   `{"code":"` + validCode + `"}`,
		userID: user.ID,
		role:   user.Role,
	})
	var enableResp struct {
		Enabled     bool     `json:"enabled"`
		BackupCodes []string `json:"backup_codes"`
	}
	decodeData(t, rr, &enableResp)
	if !enableResp.Enabled || len(enableResp.BackupCodes) != 4 {
		t.Fatalf("unexpected enable response: %+v", enableResp)
	}

	// 5. Login now returns 2fa_required=true and issues an HttpOnly challenge cookie.
	loginReq := httptest.NewRequest(http.MethodPost, "/api/user/login", strings.NewReader(`{"username":"alice2fa","password":"secret"}`))
	loginReq.Header.Set("Content-Type", "application/json")
	loginReq.Header.Set("User-Agent", "TestBrowser/1.0")
	loginReq.RemoteAddr = "127.0.0.1:12345"
	loginRR := httptest.NewRecorder()
	Login(loginRR, loginReq)

	var challengeResp struct {
		TwoFARequired bool   `json:"2fa_required"`
		Username      string `json:"username"`
	}
	decodeData(t, loginRR, &challengeResp)
	if !challengeResp.TwoFARequired || challengeResp.Username != "alice2fa" {
		t.Fatalf("unexpected login challenge response: %+v", challengeResp)
	}
	challengeCookie := findCookie(loginRR, loginChallengeCookie)
	if challengeCookie == nil || challengeCookie.Value == "" || !challengeCookie.HttpOnly {
		t.Fatalf("expected HttpOnly %s cookie, got %+v", loginChallengeCookie, challengeCookie)
	}

	// 6. Verify2FALogin without challenge cookie fails.
	noCookieReq := httptest.NewRequest(http.MethodPost, "/api/user/login/2fa", strings.NewReader(`{"username":"alice2fa","code":"`+validCode+`"}`))
	noCookieReq.Header.Set("Content-Type", "application/json")
	noCookieRR := httptest.NewRecorder()
	Verify2FALogin(noCookieRR, noCookieReq)
	expectError(t, noCookieRR, http.StatusUnauthorized, "password verification required")

	// 7. Verify2FALogin with mismatched User-Agent fails and consumes the challenge.
	badUAReq := httptest.NewRequest(http.MethodPost, "/api/user/login/2fa", strings.NewReader(`{"username":"alice2fa","code":"`+validCode+`"}`))
	badUAReq.Header.Set("Content-Type", "application/json")
	badUAReq.Header.Set("User-Agent", "OtherBrowser/2.0")
	badUAReq.RemoteAddr = "127.0.0.1:12345"
	badUAReq.AddCookie(challengeCookie)
	badUARR := httptest.NewRecorder()
	Verify2FALogin(badUARR, badUAReq)
	expectError(t, badUARR, http.StatusUnauthorized, "password verification required")

	// Re-issue a fresh challenge cookie for the happy path.
	loginReq2 := httptest.NewRequest(http.MethodPost, "/api/user/login", strings.NewReader(`{"username":"alice2fa","password":"secret"}`))
	loginReq2.Header.Set("Content-Type", "application/json")
	loginReq2.Header.Set("User-Agent", "TestBrowser/1.0")
	loginReq2.RemoteAddr = "127.0.0.1:12345"
	loginRR2 := httptest.NewRecorder()
	Login(loginRR2, loginReq2)
	challengeCookie2 := findCookie(loginRR2, loginChallengeCookie)
	if challengeCookie2 == nil {
		t.Fatal("expected second login challenge cookie")
	}

	// 8. Verify2FALogin with matching UA/IP and valid TOTP succeeds and issues session cookie.
	verifyReq := httptest.NewRequest(http.MethodPost, "/api/user/login/2fa", strings.NewReader(`{"username":"alice2fa","code":"`+generateTOTPForTest(t, setupResp.Secret)+`"}`))
	verifyReq.Header.Set("Content-Type", "application/json")
	verifyReq.Header.Set("User-Agent", "TestBrowser/1.0")
	verifyReq.RemoteAddr = "127.0.0.1:12345"
	verifyReq.AddCookie(challengeCookie2)
	verifyRR := httptest.NewRecorder()
	Verify2FALogin(verifyRR, verifyReq)

	var verifyResp struct {
		Session string          `json:"session"`
		User    json.RawMessage `json:"user"`
	}
	decodeData(t, verifyRR, &verifyResp)
	if verifyResp.Session == "" {
		t.Fatal("expected non-empty session token after 2FA verification")
	}
	if findCookie(verifyRR, "session") == nil {
		t.Fatal("expected session cookie after 2FA verification")
	}

	// 9. Replaying the consumed challenge cookie must fail.
	replayReq := httptest.NewRequest(http.MethodPost, "/api/user/login/2fa", strings.NewReader(`{"username":"alice2fa","code":"`+generateTOTPForTest(t, setupResp.Secret)+`"}`))
	replayReq.Header.Set("Content-Type", "application/json")
	replayReq.Header.Set("User-Agent", "TestBrowser/1.0")
	replayReq.RemoteAddr = "127.0.0.1:12345"
	replayReq.AddCookie(challengeCookie2)
	replayRR := httptest.NewRecorder()
	Verify2FALogin(replayRR, replayReq)
	expectError(t, replayRR, http.StatusUnauthorized, "password verification required")

	// 10. RegenerateBackupCodes and Disable2FA with a backup code.
	rr = call(RegenerateBackupCodes, testRequest{
		method: http.MethodPost,
		target: "/api/user/2fa/backup-codes",
		body:   `{"code":"` + generateTOTPForTest(t, setupResp.Secret) + `"}`,
		userID: user.ID,
		role:   user.Role,
	})
	var regenResp struct {
		BackupCodes []string `json:"backup_codes"`
	}
	decodeData(t, rr, &regenResp)
	if len(regenResp.BackupCodes) != 4 {
		t.Fatalf("len(regenResp.BackupCodes) = %d, want 4", len(regenResp.BackupCodes))
	}

	rr = call(Disable2FA, testRequest{
		method: http.MethodPost,
		target: "/api/user/2fa/disable",
		body:   `{"code":"` + regenResp.BackupCodes[0] + `"}`,
		userID: user.ID,
		role:   user.Role,
	})
	var disableResp struct {
		Disabled bool `json:"disabled"`
	}
	decodeData(t, rr, &disableResp)
	if !disableResp.Disabled {
		t.Fatal("expected disabled=true")
	}
}

func TestLoginLockoutHTTP(t *testing.T) {
	newTestDB(t)
	middleware.ResetLoginLockout()
	t.Cleanup(middleware.ResetLoginLockout)

	_ = newUser(t, "lockuser", common.RoleUser, 100)

	for i := 0; i < 5; i++ {
		rr := call(Login, testRequest{
			method: http.MethodPost,
			target: "/api/user/login",
			body:   `{"username":"lockuser","password":"wrong"}`,
		})
		expectError(t, rr, http.StatusUnauthorized, "invalid username or password")
	}

	// Sixth attempt is locked even if the correct password is supplied.
	rr := call(Login, testRequest{
		method: http.MethodPost,
		target: "/api/user/login",
		body:   `{"username":"lockuser","password":"secret"}`,
	})
	expectError(t, rr, http.StatusTooManyRequests, "temporarily locked")
}

func TestStaffSecurityEnforcementAndDevSkip(t *testing.T) {
	newTestDB(t)
	middleware.ResetLoginLockout()
	t.Cleanup(middleware.ResetLoginLockout)

	staff := newUser(t, "staffadmin", common.RoleAdmin, 0)
	token := middleware.Sessions.CreateConfirmed(staff, sessionTTLForTest, "127.0.0.1", "TestUA")
	if token == "" {
		t.Fatal("CreateConfirmed returned empty token")
	}
	t.Cleanup(func() { middleware.Sessions.Remove(token) })

	protectedHandler := middleware.UserAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		common.ApiSuccess(w, map[string]bool{"ok": true})
	}))

	// Before changing the initial password, protected endpoints are blocked.
	req := httptest.NewRequest(http.MethodGet, "/api/admin/overview", nil)
	req.AddCookie(&http.Cookie{Name: "session", Value: token})
	rr := httptest.NewRecorder()
	protectedHandler.ServeHTTP(rr, req)
	expectError(t, rr, http.StatusForbidden, "staff security setup required")

	// Skipping 2FA is also forbidden before the initial password is changed.
	t.Setenv("STARHUB_ENV", "development")
	skipHandler := middleware.UserAuth(http.HandlerFunc(Skip2FASetup))
	skipReq := httptest.NewRequest(http.MethodPost, "/api/user/2fa/skip", nil)
	skipReq.AddCookie(&http.Cookie{Name: "session", Value: token})
	skipRR := httptest.NewRecorder()
	skipHandler.ServeHTTP(skipRR, skipReq)
	expectError(t, skipRR, http.StatusForbidden, "cannot be skipped")

	// Mark initial password as changed via UpdateUserFields (keeps StaffAccount in sync).
	if err := model.UpdateUserFields(staff.ID, map[string]any{
		"password":                  staff.Password,
		"admin_password_changed_at": time.Now().Unix(),
	}); err != nil {
		t.Fatalf("UpdateUserFields failed: %v", err)
	}

	// In production, 2FA skip remains forbidden.
	t.Setenv("STARHUB_ENV", "production")
	prodSkipReq := httptest.NewRequest(http.MethodPost, "/api/user/2fa/skip", nil)
	prodSkipReq.AddCookie(&http.Cookie{Name: "session", Value: token})
	prodSkipRR := httptest.NewRecorder()
	skipHandler.ServeHTTP(prodSkipRR, prodSkipReq)
	expectError(t, prodSkipRR, http.StatusForbidden, "cannot be skipped")

	// In development, Skip2FASetup succeeds and unlocks protected routes for this session.
	t.Setenv("STARHUB_ENV", "development")
	devSkipReq := httptest.NewRequest(http.MethodPost, "/api/user/2fa/skip", nil)
	devSkipReq.AddCookie(&http.Cookie{Name: "session", Value: token})
	devSkipRR := httptest.NewRecorder()
	skipHandler.ServeHTTP(devSkipRR, devSkipReq)
	expectStatus(t, devSkipRR, http.StatusOK)

	allowedReq := httptest.NewRequest(http.MethodGet, "/api/admin/overview", nil)
	allowedReq.AddCookie(&http.Cookie{Name: "session", Value: token})
	allowedRR := httptest.NewRecorder()
	protectedHandler.ServeHTTP(allowedRR, allowedReq)
	expectStatus(t, allowedRR, http.StatusOK)
}
