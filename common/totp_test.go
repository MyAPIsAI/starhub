package common

import (
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/pquerna/otp/totp"
)

func TestGenerateAndValidateTOTPCode(t *testing.T) {
	key, err := GenerateTOTPSecret("alice")
	if err != nil {
		t.Fatalf("GenerateTOTPSecret failed: %v", err)
	}
	if key.Secret() == "" {
		t.Fatal("expected non-empty TOTP secret")
	}
	if key.Issuer() != "StarHub" {
		t.Fatalf("issuer = %q, want %q", key.Issuer(), "StarHub")
	}
	if key.AccountName() != "alice" {
		t.Fatalf("accountName = %q, want %q", key.AccountName(), "alice")
	}
	if !strings.HasPrefix(key.URL(), "otpauth://totp/") {
		t.Fatalf("unexpected otpauth URL: %q", key.URL())
	}

	validCode, err := totp.GenerateCode(key.Secret(), time.Now())
	if err != nil {
		t.Fatalf("totp.GenerateCode failed: %v", err)
	}
	if !ValidateTOTPCode(key.Secret(), validCode) {
		t.Fatalf("expected valid TOTP code %q to pass validation", validCode)
	}

	if ValidateTOTPCode(key.Secret(), "000000") && validCode != "000000" {
		t.Fatal("expected invalid TOTP code to fail validation")
	}
	if ValidateTOTPCode(key.Secret(), "not-a-code") {
		t.Fatal("expected malformed TOTP code to fail validation")
	}

	otherKey, err := GenerateTOTPSecret("bob")
	if err != nil {
		t.Fatalf("GenerateTOTPSecret(bob) failed: %v", err)
	}
	if otherKey.Secret() == key.Secret() {
		t.Fatal("expected distinct secrets for separate generations")
	}
}

func TestGenerateBackupCodes(t *testing.T) {
	codes, err := GenerateBackupCodes()
	if err != nil {
		t.Fatalf("GenerateBackupCodes failed: %v", err)
	}
	if len(codes) != 4 {
		t.Fatalf("len(codes) = %d, want 4", len(codes))
	}

	pattern := regexp.MustCompile(`^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$`)
	seen := make(map[string]struct{}, len(codes))
	for _, code := range codes {
		if !pattern.MatchString(code) {
			t.Fatalf("backup code %q does not match expected XXXX-XXXX format and charset", code)
		}
		if _, dup := seen[code]; dup {
			t.Fatalf("duplicate backup code generated: %q", code)
		}
		seen[code] = struct{}{}
	}
}
