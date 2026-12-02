package model

import (
	"errors"
	"testing"
	"time"

	"github.com/pquerna/otp/totp"
	"starhub/common"
)

func createTestUserForTwoFA(t *testing.T, username string, role int) *User {
	t.Helper()
	hashed, err := common.HashPassword("StrongPass123")
	if err != nil {
		t.Fatalf("HashPassword failed: %v", err)
	}
	u := &User{
		Username: username,
		Password: hashed,
		Role:     role,
		Status:   common.StatusEnabled,
		Group:    common.DefaultGroup,
		AffCode:  common.GenerateAffCode(),
	}
	if err := CreateUser(u); err != nil {
		t.Fatalf("CreateUser(%s) failed: %v", username, err)
	}
	return u
}

func currentTOTPCode(t *testing.T, secret string) string {
	t.Helper()
	code, err := totp.GenerateCode(secret, time.Now())
	if err != nil {
		t.Fatalf("totp.GenerateCode failed: %v", err)
	}
	return code
}

func TestTwoFALifecycleAndBackupCodes(t *testing.T) {
	newTestDB(t)
	user := createTestUserForTwoFA(t, "alice", common.RoleUser)

	// Initially 2FA is not enabled.
	if _, err := GetTwoFA(user.ID); !errors.Is(err, Err2FANotEnabled) {
		t.Fatalf("GetTwoFA error = %v, want Err2FANotEnabled", err)
	}

	// Setup pending secret and verify overwriting pending setup works.
	key1, err := common.GenerateTOTPSecret(user.Username)
	if err != nil {
		t.Fatalf("GenerateTOTPSecret(1) failed: %v", err)
	}
	if err := CreateTwoFASetup(user.ID, key1.Secret()); err != nil {
		t.Fatalf("CreateTwoFASetup(1) failed: %v", err)
	}
	key2, err := common.GenerateTOTPSecret(user.Username)
	if err != nil {
		t.Fatalf("GenerateTOTPSecret(2) failed: %v", err)
	}
	if err := CreateTwoFASetup(user.ID, key2.Secret()); err != nil {
		t.Fatalf("CreateTwoFASetup(2) failed: %v", err)
	}

	// Enabling with an invalid code must fail.
	if _, err := EnableTwoFA(user.ID, "000000"); !errors.Is(err, Err2FAInvalidCode) {
		t.Fatalf("EnableTwoFA with invalid code = %v, want Err2FAInvalidCode", err)
	}

	// Enabling with a valid code activates 2FA and returns 4 backup codes.
	backupCodes, err := EnableTwoFA(user.ID, currentTOTPCode(t, key2.Secret()))
	if err != nil {
		t.Fatalf("EnableTwoFA failed: %v", err)
	}
	if len(backupCodes) != 4 {
		t.Fatalf("len(backupCodes) = %d, want 4", len(backupCodes))
	}

	// Cannot overwrite or re-enable once active.
	if err := CreateTwoFASetup(user.ID, key1.Secret()); !errors.Is(err, Err2FAAlreadyOn) {
		t.Fatalf("CreateTwoFASetup when active = %v, want Err2FAAlreadyOn", err)
	}
	if _, err := EnableTwoFA(user.ID, currentTOTPCode(t, key2.Secret())); !errors.Is(err, Err2FAAlreadyOn) {
		t.Fatalf("EnableTwoFA when active = %v, want Err2FAAlreadyOn", err)
	}

	// Regenerating backup codes replaces the old set.
	newCodes, err := RegenerateBackupCodes(user.ID, currentTOTPCode(t, key2.Secret()))
	if err != nil {
		t.Fatalf("RegenerateBackupCodes failed: %v", err)
	}
	if len(newCodes) != 4 {
		t.Fatalf("len(newCodes) = %d, want 4", len(newCodes))
	}

	// Old backup code must no longer work to disable 2FA.
	if err := DisableTwoFA(user.ID, backupCodes[0]); !errors.Is(err, ErrBackupCodeInvalid) {
		t.Fatalf("DisableTwoFA with old backup code = %v, want ErrBackupCodeInvalid", err)
	}

	// Disabling with a newly generated backup code succeeds.
	if err := DisableTwoFA(user.ID, newCodes[0]); err != nil {
		t.Fatalf("DisableTwoFA with valid backup code failed: %v", err)
	}
	row, err := GetTwoFA(user.ID)
	if err != nil {
		t.Fatalf("GetTwoFA after disable failed: %v", err)
	}
	if row.IsEnabled {
		t.Fatal("expected 2FA to be disabled")
	}

	// Re-enabling works after disabling.
	if err := CreateTwoFASetup(user.ID, key1.Secret()); err != nil {
		t.Fatalf("CreateTwoFASetup after disable failed: %v", err)
	}
	if _, err := EnableTwoFA(user.ID, currentTOTPCode(t, key1.Secret())); err != nil {
		t.Fatalf("EnableTwoFA after disable failed: %v", err)
	}
	// Disabling with a valid TOTP code succeeds.
	if err := DisableTwoFA(user.ID, currentTOTPCode(t, key1.Secret())); err != nil {
		t.Fatalf("DisableTwoFA with TOTP code failed: %v", err)
	}
}

func TestVerifyTwoFALockoutAndReset(t *testing.T) {
	newTestDB(t)
	user := createTestUserForTwoFA(t, "bob", common.RoleUser)
	key, err := common.GenerateTOTPSecret(user.Username)
	if err != nil {
		t.Fatalf("GenerateTOTPSecret failed: %v", err)
	}
	if err := CreateTwoFASetup(user.ID, key.Secret()); err != nil {
		t.Fatalf("CreateTwoFASetup failed: %v", err)
	}
	if _, err := EnableTwoFA(user.ID, currentTOTPCode(t, key.Secret())); err != nil {
		t.Fatalf("EnableTwoFA failed: %v", err)
	}

	// Trigger lockout with consecutive invalid attempts.
	for i := 0; i < twofaMaxAttempts; i++ {
		if err := VerifyTwoFA(user.ID, "invalid"); !errors.Is(err, Err2FAInvalidCode) {
			t.Fatalf("attempt %d: err = %v, want Err2FAInvalidCode", i+1, err)
		}
	}

	// Even a valid code must be rejected while locked.
	if err := VerifyTwoFA(user.ID, currentTOTPCode(t, key.Secret())); !errors.Is(err, Err2FALocked) {
		t.Fatalf("VerifyTwoFA while locked = %v, want Err2FALocked", err)
	}

	// Simulate lock expiration and verify a valid code resets failed attempts.
	expired := time.Now().Add(-time.Minute)
	if err := DB.Model(&TwoFA{}).Where("user_id = ?", user.ID).Update("locked_until", &expired).Error; err != nil {
		t.Fatalf("updating locked_until failed: %v", err)
	}
	if err := VerifyTwoFA(user.ID, currentTOTPCode(t, key.Secret())); err != nil {
		t.Fatalf("VerifyTwoFA after lock expiry failed: %v", err)
	}
	row, err := GetTwoFA(user.ID)
	if err != nil {
		t.Fatalf("GetTwoFA failed: %v", err)
	}
	if row.FailedAttempts != 0 || row.LockedUntil != nil {
		t.Fatalf("expected failed attempts and lock to reset, got attempts=%d locked=%v", row.FailedAttempts, row.LockedUntil)
	}
}

func TestStaffTwoFARulesAndOperatorCLI(t *testing.T) {
	newTestDB(t)

	// Remove any seeded root so we can test OperateStaffAccount("initialize").
	if err := DB.Where("role = ?", common.RoleRoot).Delete(&User{}).Error; err != nil {
		t.Fatalf("deleting seeded root failed: %v", err)
	}

	// Weak password and missing operator/reason must be rejected.
	if err := OperateStaffAccount("initialize", "rootop", "admin123", "ops", "bootstrap"); err == nil {
		t.Fatal("expected common password to be rejected")
	}
	if err := OperateStaffAccount("initialize", "rootop", "StrongPass99", "", "bootstrap"); err == nil {
		t.Fatal("expected empty operator to be rejected")
	}
	if err := OperateStaffAccount("initialize", "rootop", "StrongPass99", "ops", ""); err == nil {
		t.Fatal("expected empty reason to be rejected")
	}

	// Valid initialization creates the root account and writes an audit entry.
	if err := OperateStaffAccount("initialize", "rootop", "StrongPass99", "ops-admin", "initial bootstrap"); err != nil {
		t.Fatalf("OperateStaffAccount(initialize) failed: %v", err)
	}
	// Second initialization must fail because a root account already exists.
	if err := OperateStaffAccount("initialize", "rootop2", "StrongPass99", "ops-admin", "duplicate"); err == nil {
		t.Fatal("expected duplicate root initialization to fail")
	}

	var initRoot User
	if err := DB.Where("username = ?", "rootop").First(&initRoot).Error; err != nil {
		t.Fatalf("expected initialized root user in users table: %v", err)
	}
	if initRoot.Role != common.RoleRoot {
		t.Fatalf("initialized root role = %d, want %d", initRoot.Role, common.RoleRoot)
	}

	staff := createTestUserForTwoFA(t, "staff-admin", common.RoleAdmin)

	// Staff cannot enable 2FA before changing the initial password.
	key, err := common.GenerateTOTPSecret(staff.Username)
	if err != nil {
		t.Fatalf("GenerateTOTPSecret failed: %v", err)
	}
	if err := CreateTwoFASetup(staff.ID, key.Secret()); err != nil {
		t.Fatalf("CreateTwoFASetup failed: %v", err)
	}
	if _, err := EnableTwoFA(staff.ID, currentTOTPCode(t, key.Secret())); !errors.Is(err, ErrStaffPasswordRequired) {
		t.Fatalf("EnableTwoFA before initial password change = %v, want ErrStaffPasswordRequired", err)
	}

	// Mark initial password as changed via UpdateUserFields; staff can now enable 2FA.
	if err := UpdateUserFields(staff.ID, map[string]any{
		"password":                  staff.Password,
		"admin_password_changed_at": time.Now().Unix(),
	}); err != nil {
		t.Fatalf("UpdateUserFields failed: %v", err)
	}
	if _, err := EnableTwoFA(staff.ID, currentTOTPCode(t, key.Secret())); err != nil {
		t.Fatalf("EnableTwoFA for staff failed: %v", err)
	}

	// Staff cannot self-disable 2FA.
	if err := DisableTwoFA(staff.ID, currentTOTPCode(t, key.Secret())); !errors.Is(err, ErrStaffFactorRequired) {
		t.Fatalf("DisableTwoFA for staff = %v, want ErrStaffFactorRequired", err)
	}

	// Non-staff factor reset via operator CLI must be rejected.
	regular := createTestUserForTwoFA(t, "regular-user", common.RoleUser)
	if err := OperateStaffAccount("reset-2fa", regular.Username, "", "ops-admin", "not allowed"); err == nil {
		t.Fatal("expected reset-2fa on non-staff account to fail")
	}

	// Operator reset-2fa clears factor, backup codes, bumps deactivation_version, and writes audit log.
	beforeVersion := staff.DeactivationVersion
	if err := OperateStaffAccount("reset-2fa", staff.Username, "", "ops-admin", "lost device"); err != nil {
		t.Fatalf("OperateStaffAccount(reset-2fa) failed: %v", err)
	}
	if _, err := GetTwoFA(staff.ID); !errors.Is(err, Err2FANotEnabled) {
		t.Fatalf("GetTwoFA after reset = %v, want Err2FANotEnabled", err)
	}
	var backupCount int64
	if err := DB.Model(&TwoFABackupCode{}).Where("user_id = ?", staff.ID).Count(&backupCount).Error; err != nil {
		t.Fatalf("counting backup codes failed: %v", err)
	}
	if backupCount != 0 {
		t.Fatalf("backup code count = %d, want 0", backupCount)
	}
	updatedStaff, err := GetUserByID(staff.ID)
	if err != nil {
		t.Fatalf("GetUserByID failed: %v", err)
	}
	if updatedStaff.DeactivationVersion != beforeVersion+1 {
		t.Fatalf("deactivation_version = %d, want %d", updatedStaff.DeactivationVersion, beforeVersion+1)
	}
	var audit AuditLog
	if err := DB.Where("user_id = ? AND path = ?", staff.ID, "/operator/reset-2fa").First(&audit).Error; err != nil {
		t.Fatalf("expected audit log for operator reset-2fa: %v", err)
	}
	if audit.Username != "ops-admin" || audit.Reason != "lost device" {
		t.Fatalf("unexpected audit entry: username=%q reason=%q", audit.Username, audit.Reason)
	}
}
