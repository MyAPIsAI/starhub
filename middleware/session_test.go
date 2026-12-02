package middleware

import (
	"testing"
	"time"

	"github.com/pquerna/otp/totp"
	"starhub/common"
	"starhub/model"
)

func createSessionTestUser(t *testing.T, username string, role int) *model.User {
	t.Helper()
	hashed, err := common.HashPassword("SessionPass123")
	if err != nil {
		t.Fatalf("HashPassword failed: %v", err)
	}
	u := &model.User{
		Username: username,
		Password: hashed,
		Role:     role,
		Status:   common.StatusEnabled,
		Group:    common.DefaultGroup,
		AffCode:  common.GenerateAffCode(),
	}
	if err := model.CreateUser(u); err != nil {
		t.Fatalf("CreateUser(%s) failed: %v", username, err)
	}
	fresh, err := model.GetUserByID(u.ID)
	if err != nil {
		t.Fatalf("GetUserByID(%d) failed: %v", u.ID, err)
	}
	return fresh
}

func TestSessionCreateConfirmedValidation(t *testing.T) {
	setupAutoRoutingDB(t)
	store := &SessionStore{data: map[string]*sessionData{}}

	user := createSessionTestUser(t, "sess-alice", common.RoleUser)

	// Valid user creates a confirmed session.
	token := store.CreateConfirmed(user, time.Hour, "10.0.0.1", "Chrome")
	if token == "" {
		t.Fatal("expected non-empty session token")
	}
	uid, ok := store.Get(token)
	if !ok || uid != user.ID {
		t.Fatalf("Get(token) = (%d, %v), want (%d, true)", uid, ok, user.ID)
	}

	// Stale password snapshot is rejected.
	stale := *user
	stale.Password = "outdated-hash"
	if tok := store.CreateConfirmed(&stale, time.Hour); tok != "" {
		t.Fatal("expected CreateConfirmed to reject stale password")
	}

	// Disabled user is rejected.
	if err := model.DB.Model(&model.User{}).Where("id = ?", user.ID).Update("status", common.StatusDisabled).Error; err != nil {
		t.Fatalf("disabling user failed: %v", err)
	}
	if tok := store.CreateConfirmed(user, time.Hour); tok != "" {
		t.Fatal("expected CreateConfirmed to reject disabled user")
	}
}

func TestSessionStaffVerifiedAndPasswordRefresh(t *testing.T) {
	setupAutoRoutingDB(t)
	store := &SessionStore{data: map[string]*sessionData{}}

	staff := createSessionTestUser(t, "sess-staff", common.RoleAdmin)

	// Mark initial password changed so 2FA can be enabled.
	if err := model.UpdateUserFields(staff.ID, map[string]any{
		"password":                  staff.Password,
		"admin_password_changed_at": time.Now().Unix(),
	}); err != nil {
		t.Fatalf("UpdateUserFields failed: %v", err)
	}
	staff, err := model.GetUserByID(staff.ID)
	if err != nil {
		t.Fatalf("GetUserByID failed: %v", err)
	}

	key, err := common.GenerateTOTPSecret(staff.Username)
	if err != nil {
		t.Fatalf("GenerateTOTPSecret failed: %v", err)
	}
	if err := model.CreateTwoFASetup(staff.ID, key.Secret()); err != nil {
		t.Fatalf("CreateTwoFASetup failed: %v", err)
	}

	// Creating a 2FA-bound session before enabling 2FA must fail.
	if tok := store.CreateConfirmed(staff, time.Hour, "127.0.0.1", "UA", key.Secret()); tok != "" {
		t.Fatal("expected CreateConfirmed to reject unenabled 2FA secret")
	}

	code, err := totp.GenerateCode(key.Secret(), time.Now())
	if err != nil {
		t.Fatalf("totp.GenerateCode failed: %v", err)
	}
	if _, err := model.EnableTwoFA(staff.ID, code); err != nil {
		t.Fatalf("EnableTwoFA failed: %v", err)
	}

	// Wrong factor secret is rejected.
	if tok := store.CreateConfirmed(staff, time.Hour, "127.0.0.1", "UA", "WRONGSECRET"); tok != "" {
		t.Fatal("expected CreateConfirmed to reject mismatched TOTP secret")
	}

	// Correct factor secret creates a staff-verified session.
	token := store.CreateConfirmed(staff, time.Hour, "127.0.0.1", "UA", key.Secret())
	if token == "" {
		t.Fatal("expected confirmed session with valid TOTP secret")
	}
	if !store.StaffVerified(token, staff) {
		t.Fatal("expected StaffVerified to return true")
	}
	if !store.CurrentGeneration(token, staff) {
		t.Fatal("expected CurrentGeneration to return true")
	}

	// Refreshing password proof updates passwordProof and invalidates old StaffVerified evidence.
	newHash, err := common.HashPassword("NewStrongPass456")
	if err != nil {
		t.Fatalf("HashPassword failed: %v", err)
	}
	if err := model.UpdateUserFields(staff.ID, map[string]any{"password": newHash}); err != nil {
		t.Fatalf("UpdateUserFields(new password) failed: %v", err)
	}
	if !store.RefreshPasswordProof(token, staff, newHash) {
		t.Fatal("expected RefreshPasswordProof to succeed")
	}
	updatedStaff, err := model.GetUserByID(staff.ID)
	if err != nil {
		t.Fatalf("GetUserByID after password change failed: %v", err)
	}
	if store.StaffVerified(token, updatedStaff) {
		t.Fatal("expected StaffVerified to be false after password change until re-sign-in")
	}

	// Bumping deactivation_version invalidates CurrentGeneration.
	if err := model.DB.Model(&model.User{}).Where("id = ?", staff.ID).Update("deactivation_version", updatedStaff.DeactivationVersion+1).Error; err != nil {
		t.Fatalf("bumping deactivation_version failed: %v", err)
	}
	bumpedStaff, err := model.GetUserByID(staff.ID)
	if err != nil {
		t.Fatalf("GetUserByID after bump failed: %v", err)
	}
	if store.CurrentGeneration(token, bumpedStaff) {
		t.Fatal("expected CurrentGeneration to return false after deactivation_version bump")
	}
}

func TestSessionListRemoveAllExceptAndExpiry(t *testing.T) {
	store := &SessionStore{data: map[string]*sessionData{}}

	t1 := store.CreateWithDevice(42, time.Hour, "10.0.0.1", "Laptop")
	t2 := store.CreateWithDevice(42, time.Hour, "10.0.0.2", "Phone")
	otherUserTok := store.CreateWithDevice(99, time.Hour, "10.0.0.3", "Other")

	infos := store.ListByUser(42, t1)
	if len(infos) != 2 {
		t.Fatalf("len(ListByUser) = %d, want 2", len(infos))
	}
	currentCount := 0
	for _, info := range infos {
		if info.IsCurrent {
			currentCount++
			if info.IP != "10.0.0.1" || info.DeviceName != "Laptop" {
				t.Fatalf("unexpected current session metadata: %+v", info)
			}
		}
	}
	if currentCount != 1 {
		t.Fatalf("current session count = %d, want 1", currentCount)
	}

	// RemoveAllExcept removes only other sessions of the same user.
	removed := store.RemoveAllExcept(42, t1)
	if removed != 1 {
		t.Fatalf("removed = %d, want 1", removed)
	}
	if _, ok := store.Get(t2); ok {
		t.Fatal("expected t2 to be removed")
	}
	if _, ok := store.Get(t1); !ok {
		t.Fatal("expected current session t1 to remain active")
	}
	if _, ok := store.Get(otherUserTok); !ok {
		t.Fatal("expected other user's session to remain active")
	}

	// Verify idle expiry and max lifetime enforcement in activeSession.
	now := time.Now()
	idleExpired := &sessionData{
		userID:     42,
		created:    now.Add(-8 * 24 * time.Hour),
		lastActive: now.Add(-(SessionIdleExpiry + time.Minute)),
		expires:    now.Add(time.Hour),
	}
	if activeSession(idleExpired, now) {
		t.Fatal("expected idle-expired session to be inactive")
	}

	maxLifeExpired := &sessionData{
		userID:     42,
		created:    now.Add(-(SessionMaxLifetime + time.Minute)),
		lastActive: now.Add(-time.Minute),
		expires:    now.Add(time.Hour),
	}
	if activeSession(maxLifeExpired, now) {
		t.Fatal("expected max-lifetime-expired session to be inactive")
	}
}

func TestSessionTokenAndPlaygroundUnlocks(t *testing.T) {
	store := &SessionStore{data: map[string]*sessionData{}}
	now := time.Now()

	user := &model.User{ID: 7, Password: "pw-hash-1", DeactivationVersion: 0}
	token := store.Create(user.ID, time.Hour)

	// Token unlock succeeds and expires after TokenUnlockWindow.
	if !store.UnlockToken(token, user.ID, 101, user.Password, "fp-1", now) {
		t.Fatal("UnlockToken failed")
	}
	if exp, ok := store.TokenUnlockExpiry(token, user.ID, 101, user.Password, "fp-1", now.Add(time.Minute)); !ok || !exp.Equal(now.Add(TokenUnlockWindow)) {
		t.Fatalf("unexpected TokenUnlockExpiry: (%v, %v)", exp, ok)
	}
	if _, ok := store.TokenUnlockExpiry(token, user.ID, 101, "wrong-pw", "fp-1", now.Add(time.Minute)); ok {
		t.Fatal("expected password mismatch to invalidate token unlock")
	}

	// Playground unlock binds to user password and fingerprint.
	if !store.UnlockPlaygroundToken(token, user, 202, "pg-fp", now) {
		t.Fatal("UnlockPlaygroundToken failed")
	}
	if !store.PlaygroundTokenUnlocked(token, user, 202, "pg-fp", now.Add(time.Minute)) {
		t.Fatal("expected playground token to be unlocked")
	}
	if store.PlaygroundTokenUnlocked(token, user, 202, "other-fp", now.Add(time.Minute)) {
		t.Fatal("expected fingerprint mismatch to fail playground unlock")
	}
}
