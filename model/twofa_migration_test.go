package model

import (
	"errors"
	"testing"
	"time"

	"starhub/common"
)

func TestMigrateLegacyStaffTwoFAIsIdempotent(t *testing.T) {
	newTestDB(t)

	staff := createTestUserForTwoFA(t, "legacy-staff", common.RoleAdmin)
	if err := DB.Model(&StaffAccount{}).Where("id = ?", staff.ID).Update("must_change_password", false).Error; err != nil {
		t.Fatalf("updating must_change_password failed: %v", err)
	}

	// Enroll a legacy encrypted TOTP secret via VerifyStaffOTP.
	legacySecret, err := NewTOTPSecret()
	if err != nil {
		t.Fatalf("NewTOTPSecret failed: %v", err)
	}
	now := time.Now()
	code, err := TOTPCode(legacySecret, now.Unix()/30)
	if err != nil {
		t.Fatalf("TOTPCode failed: %v", err)
	}
	if _, err := VerifyStaffOTP(staff.ID, 0, code, legacySecret, now); err != nil {
		t.Fatalf("VerifyStaffOTP failed: %v", err)
	}

	// Before migration, the unified TwoFA table has no record for this staff account.
	if _, err := GetTwoFA(staff.ID); !errors.Is(err, Err2FANotEnabled) {
		t.Fatalf("GetTwoFA before migration = %v, want Err2FANotEnabled", err)
	}

	// Run legacy migration and verify the decrypted secret is imported as enabled.
	if err := migrateLegacyStaffTwoFA(DB); err != nil {
		t.Fatalf("migrateLegacyStaffTwoFA(1) failed: %v", err)
	}
	migrated, err := GetTwoFA(staff.ID)
	if err != nil {
		t.Fatalf("GetTwoFA after migration failed: %v", err)
	}
	if !migrated.IsEnabled || migrated.Secret != legacySecret {
		t.Fatalf("unexpected migrated TwoFA: enabled=%v secret=%q want=%q", migrated.IsEnabled, migrated.Secret, legacySecret)
	}

	// Running migration again must be idempotent and leave existing records intact.
	if err := migrateLegacyStaffTwoFA(DB); err != nil {
		t.Fatalf("migrateLegacyStaffTwoFA(2) failed: %v", err)
	}
	var count int64
	if err := DB.Model(&TwoFA{}).Where("user_id = ?", staff.ID).Count(&count).Error; err != nil {
		t.Fatalf("counting TwoFA rows failed: %v", err)
	}
	if count != 1 {
		t.Fatalf("TwoFA row count = %d, want 1", count)
	}
}

func TestGetLoginUserByUsernameResolvesBothRealms(t *testing.T) {
	newTestDB(t)

	customer := createTestUserForTwoFA(t, "cust-login", common.RoleUser)
	staff := createTestUserForTwoFA(t, "staff-login", common.RoleAdmin)

	gotCust, err := GetLoginUserByUsername(customer.Username)
	if err != nil {
		t.Fatalf("GetLoginUserByUsername(customer) failed: %v", err)
	}
	if gotCust.ID != customer.ID || gotCust.Role != common.RoleUser {
		t.Fatalf("unexpected customer login user: %+v", gotCust)
	}

	gotStaff, err := GetLoginUserByUsername(staff.Username)
	if err != nil {
		t.Fatalf("GetLoginUserByUsername(staff) failed: %v", err)
	}
	if gotStaff.ID != staff.ID || gotStaff.Role != common.RoleAdmin || gotStaff.AccountKind != "staff" {
		t.Fatalf("unexpected staff login user: %+v", gotStaff)
	}

	// Customer-only lookup must not return staff accounts.
	if _, err := GetUserByUsername(staff.Username); !errors.Is(err, ErrUserNotFound) {
		t.Fatalf("GetUserByUsername(staff) = %v, want ErrUserNotFound", err)
	}

	// Missing username returns ErrUserNotFound.
	if _, err := GetLoginUserByUsername("no-such-account"); !errors.Is(err, ErrUserNotFound) {
		t.Fatalf("GetLoginUserByUsername(missing) = %v, want ErrUserNotFound", err)
	}
}
