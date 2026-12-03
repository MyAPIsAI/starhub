package common

import (
	"encoding/hex"
	"regexp"
	"strings"
	"testing"
)

func TestGenerateTokenKeyCharset(t *testing.T) {
	k1 := GenerateTokenKey()
	k2 := GenerateTokenKey()

	if !strings.HasPrefix(k1, tokenKeyPrefix) {
		t.Fatalf("token key %q missing prefix %q", k1, tokenKeyPrefix)
	}
	wantLen := len(tokenKeyPrefix) + tokenKeyLength
	if len(k1) != wantLen {
		t.Fatalf("len(tokenKey) = %d, want %d", len(k1), wantLen)
	}
	body := strings.TrimPrefix(k1, tokenKeyPrefix)
	if !regexp.MustCompile(`^[A-Za-z0-9]{48}$`).MatchString(body) {
		t.Fatalf("token key body %q contains unexpected characters", body)
	}
	if k1 == k2 {
		t.Fatal("expected distinct token keys on consecutive calls")
	}
}

func TestGenerateSessionKey(t *testing.T) {
	s1 := GenerateSessionKey()
	s2 := GenerateSessionKey()

	if len(s1) != 64 {
		t.Fatalf("len(sessionKey) = %d, want 64", len(s1))
	}
	if _, err := hex.DecodeString(s1); err != nil {
		t.Fatalf("session key is not valid hex: %v", err)
	}
	if s1 == s2 {
		t.Fatal("expected distinct session keys on consecutive calls")
	}
}

func TestMaskKeyBoundaries(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{name: "empty", in: "", want: "******"},
		{name: "short", in: "sk-12345", want: "******"},
		{name: "boundary_12", in: "123456789012", want: "******"},
		{name: "boundary_13", in: "1234567890123", want: "123456******0123"},
		{name: "standard_token", in: "sk-abcdef1234567890wxyz", want: "sk-abc******wxyz"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := MaskKey(tc.in); got != tc.want {
				t.Fatalf("MaskKey(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestGenerateAffCode(t *testing.T) {
	pattern := regexp.MustCompile(`^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$`)
	seen := make(map[string]struct{}, 20)
	for i := 0; i < 20; i++ {
		code := GenerateAffCode()
		if !pattern.MatchString(code) {
			t.Fatalf("aff code %q violates format or allowed charset", code)
		}
		if strings.ContainsAny(code, "01IOl") {
			t.Fatalf("aff code %q contains ambiguous character", code)
		}
		seen[code] = struct{}{}
	}
	if len(seen) < 2 {
		t.Fatal("expected GenerateAffCode to produce random values")
	}
}
