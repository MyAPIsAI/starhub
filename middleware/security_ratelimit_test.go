package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"starhub/common"
)

func TestPasswordVerificationRateLimit(t *testing.T) {
	passwordVerificationLimiter = newFixedWindowLimiter(PasswordVerificationLimitPerMinute)
	t.Cleanup(func() {
		passwordVerificationLimiter = newFixedWindowLimiter(PasswordVerificationLimitPerMinute)
	})

	handler := PasswordVerificationRateLimit(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// Unauthenticated request (no CtxUserID) is rejected with 401.
	noAuthReq := httptest.NewRequest(http.MethodPost, "/api/token/verify-password", nil)
	noAuthRR := httptest.NewRecorder()
	handler.ServeHTTP(noAuthRR, noAuthReq)
	if noAuthRR.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status = %d, want 401", noAuthRR.Code)
	}

	// Same user is allowed up to PasswordVerificationLimitPerMinute even across distinct IPs.
	for i := 0; i < PasswordVerificationLimitPerMinute; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/token/verify-password", nil)
		req.RemoteAddr = "10.0.0.1:1000"
		req = req.WithContext(common.WithValues(req.Context(), common.CtxUserID, int64(701)))
		rr := httptest.NewRecorder()
		handler.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Fatalf("attempt %d: status = %d, want 200", i+1, rr.Code)
		}
	}

	// Next request for the same user from a different IP is still rate-limited.
	overReq := httptest.NewRequest(http.MethodPost, "/api/token/verify-password", nil)
	overReq.RemoteAddr = "10.0.0.2:2000"
	overReq = overReq.WithContext(common.WithValues(overReq.Context(), common.CtxUserID, int64(701)))
	overRR := httptest.NewRecorder()
	handler.ServeHTTP(overRR, overReq)
	if overRR.Code != http.StatusTooManyRequests {
		t.Fatalf("over-limit status = %d, want 429", overRR.Code)
	}

	// A different user has an independent bucket and succeeds.
	otherReq := httptest.NewRequest(http.MethodPost, "/api/token/verify-password", nil)
	otherReq.RemoteAddr = "10.0.0.1:3000"
	otherReq = otherReq.WithContext(common.WithValues(otherReq.Context(), common.CtxUserID, int64(702)))
	otherRR := httptest.NewRecorder()
	handler.ServeHTTP(otherRR, otherReq)
	if otherRR.Code != http.StatusOK {
		t.Fatalf("other user status = %d, want 200", otherRR.Code)
	}
}

func TestStaffLoginRateLimit(t *testing.T) {
	staffLoginLimiter = newFixedWindowLimiter(10)
	t.Cleanup(func() {
		staffLoginLimiter = newFixedWindowLimiter(10)
	})

	handler := StaffLoginRateLimit(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	for i := 0; i < 10; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/staff/login", nil)
		req.RemoteAddr = "192.0.2.10:1234"
		rr := httptest.NewRecorder()
		handler.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Fatalf("attempt %d: status = %d, want 200", i+1, rr.Code)
		}
	}

	// 11th request from the same IP is rate-limited.
	overReq := httptest.NewRequest(http.MethodPost, "/api/staff/login", nil)
	overReq.RemoteAddr = "192.0.2.10:5678"
	overRR := httptest.NewRecorder()
	handler.ServeHTTP(overRR, overReq)
	if overRR.Code != http.StatusTooManyRequests {
		t.Fatalf("over-limit status = %d, want 429", overRR.Code)
	}

	// Different IP is unaffected.
	otherIPReq := httptest.NewRequest(http.MethodPost, "/api/staff/login", nil)
	otherIPReq.RemoteAddr = "192.0.2.20:1234"
	otherIPRR := httptest.NewRecorder()
	handler.ServeHTTP(otherIPRR, otherIPReq)
	if otherIPRR.Code != http.StatusOK {
		t.Fatalf("other IP status = %d, want 200", otherIPRR.Code)
	}
}
