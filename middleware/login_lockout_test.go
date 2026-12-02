package middleware

import (
	"testing"
	"time"
)

func TestLoginLockoutThresholdAndReset(t *testing.T) {
	ResetLoginLockout()
	t.Cleanup(ResetLoginLockout)

	account := "alice"
	if locked, remaining := IsLocked(account); locked || remaining != 0 {
		t.Fatalf("expected unlocked account initially, got locked=%v remaining=%v", locked, remaining)
	}

	for i := 1; i < maxFailedAttempts; i++ {
		RecordLoginFailure(account)
		if locked, _ := IsLocked(account); locked {
			t.Fatalf("account locked early after %d failures (threshold %d)", i, maxFailedAttempts)
		}
	}

	RecordLoginFailure(account)
	locked, remaining := IsLocked(account)
	if !locked {
		t.Fatalf("expected account to be locked after %d failures", maxFailedAttempts)
	}
	if remaining <= 0 || remaining > lockDuration {
		t.Fatalf("unexpected remaining lock duration: %v", remaining)
	}

	// Other accounts must remain unaffected.
	if otherLocked, _ := IsLocked("bob"); otherLocked {
		t.Fatal("locking one account must not affect other accounts")
	}

	// Recording a successful login clears the lockout state.
	RecordLoginSuccess(account)
	if locked, remaining := IsLocked(account); locked || remaining != 0 {
		t.Fatalf("expected account to be unlocked after RecordLoginSuccess, got locked=%v remaining=%v", locked, remaining)
	}
}

func TestLoginLockoutAttemptWindowExpiry(t *testing.T) {
	ResetLoginLockout()
	t.Cleanup(ResetLoginLockout)

	account := "window-user"
	for i := 0; i < maxFailedAttempts-1; i++ {
		RecordLoginFailure(account)
	}

	// Simulate failures that occurred outside attemptWindow.
	loginLockout.mu.Lock()
	loginLockout.attempts[account].firstFail = time.Now().Add(-(attemptWindow + time.Minute))
	loginLockout.mu.Unlock()

	// Next failure should reset the window instead of triggering a lockout.
	RecordLoginFailure(account)
	if locked, _ := IsLocked(account); locked {
		t.Fatal("expected expired failure window to reset counter instead of locking")
	}
}

func TestLoginLockoutExpiresAfterDuration(t *testing.T) {
	ResetLoginLockout()
	t.Cleanup(ResetLoginLockout)

	account := "expired-lock"
	for i := 0; i < maxFailedAttempts; i++ {
		RecordLoginFailure(account)
	}
	if locked, _ := IsLocked(account); !locked {
		t.Fatal("expected account to be locked")
	}

	// Backdate lockedUntil to verify expiry.
	loginLockout.mu.Lock()
	loginLockout.attempts[account].lockedUntil = time.Now().Add(-time.Second)
	loginLockout.mu.Unlock()

	if locked, remaining := IsLocked(account); locked || remaining != 0 {
		t.Fatalf("expected lock to expire, got locked=%v remaining=%v", locked, remaining)
	}
}
