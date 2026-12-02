package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/setting"
)

func TestRegisterValidationAndAffiliateBonus(t *testing.T) {
	newTestDB(t)

	// Invalid username, password, and email are rejected.
	rr := call(Register, testRequest{
		method: http.MethodPost,
		target: "/api/user/register",
		body:   `{"username":"ab","password":"password123"}`,
	})
	expectError(t, rr, http.StatusBadRequest, "username must be")

	rr = call(Register, testRequest{
		method: http.MethodPost,
		target: "/api/user/register",
		body:   `{"username":"valid_user","password":"123"}`,
	})
	expectError(t, rr, http.StatusBadRequest, "password must be")

	rr = call(Register, testRequest{
		method: http.MethodPost,
		target: "/api/user/register",
		body:   `{"username":"valid_user","password":"password123","email":"bad-email"}`,
	})
	expectError(t, rr, http.StatusBadRequest, "invalid email")

	// Valid registration with inviter aff_code credits inviter register bonus.
	inviter := newUser(t, "inviter1", common.RoleUser, 100)
	if err := setting.UpdateAffiliate(setting.OptionKeyAffRegisterBonus, "50"); err != nil {
		t.Fatalf("UpdateAffiliate failed: %v", err)
	}

	rr = call(Register, testRequest{
		method: http.MethodPost,
		target: "/api/user/register",
		body:   `{"username":"newbie1","password":"password123","email":"newbie1@example.com","aff_code":"` + inviter.AffCode + `"}`,
	})
	var created struct {
		ID       int64  `json:"id"`
		Username string `json:"username"`
	}
	decodeData(t, rr, &created)
	if created.Username != "newbie1" || created.ID == 0 {
		t.Fatalf("unexpected registered user: %+v", created)
	}

	updatedInviter, err := model.GetUserByID(inviter.ID)
	if err != nil {
		t.Fatalf("GetUserByID(inviter) failed: %v", err)
	}
	if updatedInviter.Quota != 150 {
		t.Fatalf("inviter quota = %d, want 150", updatedInviter.Quota)
	}

	// Duplicate username returns 409 Conflict.
	rr = call(Register, testRequest{
		method: http.MethodPost,
		target: "/api/user/register",
		body:   `{"username":"newbie1","password":"password123"}`,
	})
	expectError(t, rr, http.StatusConflict, "username already exists")
}

func TestGetSelfReportsAdminSecurityRequired(t *testing.T) {
	newTestDB(t)

	// Regular customer does not require admin security setup.
	cust := newUser(t, "self-cust", common.RoleUser, 0)
	custTok := middleware.Sessions.CreateConfirmed(cust, sessionTTLForTest, "127.0.0.1", "UA")
	t.Cleanup(func() { middleware.Sessions.Remove(custTok) })

	selfHandler := middleware.UserAuth(http.HandlerFunc(GetSelf))
	req := httptest.NewRequest(http.MethodGet, "/api/user/self", nil)
	req.AddCookie(&http.Cookie{Name: "session", Value: custTok})
	rr := httptest.NewRecorder()
	selfHandler.ServeHTTP(rr, req)

	var custSelf struct {
		AdminSecurityRequired bool `json:"admin_security_required"`
	}
	decodeData(t, rr, &custSelf)
	if custSelf.AdminSecurityRequired {
		t.Fatal("expected admin_security_required=false for customer")
	}

	// Staff without initial password change or 2FA requires admin security setup.
	staff := newUser(t, "self-staff", common.RoleAdmin, 0)
	staffTok := middleware.Sessions.CreateConfirmed(staff, sessionTTLForTest, "127.0.0.1", "UA")
	t.Cleanup(func() { middleware.Sessions.Remove(staffTok) })

	staffReq := httptest.NewRequest(http.MethodGet, "/api/user/self", nil)
	staffReq.AddCookie(&http.Cookie{Name: "session", Value: staffTok})
	staffRR := httptest.NewRecorder()
	selfHandler.ServeHTTP(staffRR, staffReq)

	var staffSelf struct {
		AdminSecurityRequired bool `json:"admin_security_required"`
	}
	decodeData(t, staffRR, &staffSelf)
	if !staffSelf.AdminSecurityRequired {
		t.Fatal("expected admin_security_required=true for unverified staff")
	}

	// After changing initial password and skipping 2FA in development, flag clears.
	if err := model.UpdateUserFields(staff.ID, map[string]any{
		"password":                  staff.Password,
		"admin_password_changed_at": time.Now().Unix(),
	}); err != nil {
		t.Fatalf("UpdateUserFields failed: %v", err)
	}
	t.Setenv("STARHUB_ENV", "development")
	skipHandler := middleware.UserAuth(http.HandlerFunc(Skip2FASetup))
	skipReq := httptest.NewRequest(http.MethodPost, "/api/user/2fa/skip", nil)
	skipReq.AddCookie(&http.Cookie{Name: "session", Value: staffTok})
	skipRR := httptest.NewRecorder()
	skipHandler.ServeHTTP(skipRR, skipReq)

	var afterSkip struct {
		AdminSecurityRequired bool `json:"admin_security_required"`
	}
	decodeData(t, skipRR, &afterSkip)
	if afterSkip.AdminSecurityRequired {
		t.Fatal("expected admin_security_required=false after development 2FA skip")
	}
}

func TestListAndTerminateOtherSessions(t *testing.T) {
	newTestDB(t)

	user := newUser(t, "multi-sess", common.RoleUser, 0)
	other := newUser(t, "other-sess", common.RoleUser, 0)

	s1 := middleware.Sessions.CreateConfirmed(user, sessionTTLForTest, "10.0.0.1", "Desktop")
	s2 := middleware.Sessions.CreateConfirmed(user, sessionTTLForTest, "10.0.0.2", "Mobile")
	sOther := middleware.Sessions.CreateConfirmed(other, sessionTTLForTest, "10.0.0.3", "Other")
	t.Cleanup(func() {
		middleware.Sessions.Remove(s1)
		middleware.Sessions.Remove(s2)
		middleware.Sessions.Remove(sOther)
	})

	listHandler := middleware.UserAuth(http.HandlerFunc(ListSessions))
	listReq := httptest.NewRequest(http.MethodGet, "/api/user/sessions", nil)
	listReq.AddCookie(&http.Cookie{Name: "session", Value: s1})
	listRR := httptest.NewRecorder()
	listHandler.ServeHTTP(listRR, listReq)

	var sessions []middleware.SessionInfo
	decodeData(t, listRR, &sessions)
	if len(sessions) != 2 {
		t.Fatalf("len(sessions) = %d, want 2", len(sessions))
	}

	termHandler := middleware.UserAuth(http.HandlerFunc(TerminateOtherSessions))
	termReq := httptest.NewRequest(http.MethodPost, "/api/user/sessions/terminate-others", nil)
	termReq.AddCookie(&http.Cookie{Name: "session", Value: s1})
	termRR := httptest.NewRecorder()
	termHandler.ServeHTTP(termRR, termReq)

	var termResp struct {
		Terminated int   `json:"terminated"`
		UserID     int64 `json:"user_id"`
	}
	decodeData(t, termRR, &termResp)
	if termResp.Terminated != 1 || termResp.UserID != user.ID {
		t.Fatalf("unexpected terminate response: %+v", termResp)
	}
	if _, ok := middleware.Sessions.Get(s1); !ok {
		t.Fatal("expected current session s1 to remain active")
	}
	if _, ok := middleware.Sessions.Get(s2); ok {
		t.Fatal("expected other session s2 to be terminated")
	}
	if _, ok := middleware.Sessions.Get(sOther); !ok {
		t.Fatal("expected another user's session to remain unaffected")
	}
}

func TestListUsersExcludesStaffAndUpdateUserGuards(t *testing.T) {
	newTestDB(t)

	cust := newUser(t, "realm-cust", common.RoleUser, 500)
	staff := newUser(t, "realm-staff", common.RoleAdmin, 0)

	// ListUsers must only expose customer accounts.
	rr := call(ListUsers, testRequest{
		method: http.MethodGet,
		target: "/api/user",
		userID: staff.ID,
		role:   staff.Role,
	})
	var listed []struct {
		ID          int64  `json:"id"`
		Username    string `json:"username"`
		AccountKind string `json:"account_kind"`
	}
	decodeData(t, rr, &listed)
	for _, u := range listed {
		if u.AccountKind != "customer" || u.ID == staff.ID {
			t.Fatalf("ListUsers leaked non-customer account: %+v", u)
		}
	}

	// UpdateUser must reject targeting a staff account.
	rr = call(UpdateUser, testRequest{
		method: http.MethodPut,
		target: "/api/user",
		body:   `{"id":` + itoa(staff.ID) + `,"status":2}`,
		userID: staff.ID,
		role:   staff.Role,
	})
	expectError(t, rr, http.StatusForbidden, "internal accounts use staff management")

	// UpdateUser requires expected_quota when updating balance and detects conflicts.
	rr = call(UpdateUser, testRequest{
		method: http.MethodPut,
		target: "/api/user",
		body:   `{"id":` + itoa(cust.ID) + `,"quota":800}`,
		userID: staff.ID,
		role:   staff.Role,
	})
	expectError(t, rr, http.StatusBadRequest, "expected_quota is required")

	rr = call(UpdateUser, testRequest{
		method: http.MethodPut,
		target: "/api/user",
		body:   `{"id":` + itoa(cust.ID) + `,"quota":800,"expected_quota":999}`,
		userID: staff.ID,
		role:   staff.Role,
	})
	expectError(t, rr, http.StatusConflict, "balance changed")

	rr = call(UpdateUser, testRequest{
		method: http.MethodPut,
		target: "/api/user",
		body:   `{"id":` + itoa(cust.ID) + `,"quota":800,"expected_quota":500}`,
		userID: staff.ID,
		role:   staff.Role,
	})
	expectStatus(t, rr, http.StatusOK)
}

func TestLoginChallengeIPMismatchAndReplacement(t *testing.T) {
	newTestDB(t)
	middleware.ResetLoginLockout()
	t.Cleanup(middleware.ResetLoginLockout)

	user := newUser(t, "chal-user", common.RoleUser, 0)
	key, err := common.GenerateTOTPSecret(user.Username)
	if err != nil {
		t.Fatalf("GenerateTOTPSecret failed: %v", err)
	}
	if err := model.CreateTwoFASetup(user.ID, key.Secret()); err != nil {
		t.Fatalf("CreateTwoFASetup failed: %v", err)
	}
	if _, err := model.EnableTwoFA(user.ID, generateTOTPForTest(t, key.Secret())); err != nil {
		t.Fatalf("EnableTwoFA failed: %v", err)
	}

	// First login issues challenge c1.
	req1 := httptest.NewRequest(http.MethodPost, "/api/user/login", strings.NewReader(`{"username":"chal-user","password":"secret"}`))
	req1.Header.Set("Content-Type", "application/json")
	req1.Header.Set("User-Agent", "TestUA")
	req1.RemoteAddr = "10.0.0.10:1111"
	rr1 := httptest.NewRecorder()
	Login(rr1, req1)
	c1 := findCookie(rr1, loginChallengeCookie)
	if c1 == nil {
		t.Fatal("expected first challenge cookie")
	}

	// Second login carrying c1 replaces and invalidates c1.
	req2 := httptest.NewRequest(http.MethodPost, "/api/user/login", strings.NewReader(`{"username":"chal-user","password":"secret"}`))
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("User-Agent", "TestUA")
	req2.RemoteAddr = "10.0.0.10:2222"
	req2.AddCookie(c1)
	rr2 := httptest.NewRecorder()
	Login(rr2, req2)
	c2 := findCookie(rr2, loginChallengeCookie)
	if c2 == nil || c2.Value == c1.Value {
		t.Fatal("expected replacement challenge cookie")
	}

	// Attempting to verify with replaced c1 fails.
	oldReq := httptest.NewRequest(http.MethodPost, "/api/user/login/2fa", strings.NewReader(`{"username":"chal-user","code":"`+generateTOTPForTest(t, key.Secret())+`"}`))
	oldReq.Header.Set("Content-Type", "application/json")
	oldReq.Header.Set("User-Agent", "TestUA")
	oldReq.RemoteAddr = "10.0.0.10:3333"
	oldReq.AddCookie(c1)
	oldRR := httptest.NewRecorder()
	Verify2FALogin(oldRR, oldReq)
	expectError(t, oldRR, http.StatusUnauthorized, "password verification required")

	// Attempting to verify c2 from a different IP fails.
	badIPReq := httptest.NewRequest(http.MethodPost, "/api/user/login/2fa", strings.NewReader(`{"username":"chal-user","code":"`+generateTOTPForTest(t, key.Secret())+`"}`))
	badIPReq.Header.Set("Content-Type", "application/json")
	badIPReq.Header.Set("User-Agent", "TestUA")
	badIPReq.RemoteAddr = "10.0.0.99:4444"
	badIPReq.AddCookie(c2)
	badIPRR := httptest.NewRecorder()
	Verify2FALogin(badIPRR, badIPReq)
	expectError(t, badIPRR, http.StatusUnauthorized, "password verification required")
}
