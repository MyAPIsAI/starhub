package gemini

import "testing"

func TestChatURLVersionPinning(t *testing.T) {
	adaptor := New()
	for _, tc := range []struct {
		base, want string
	}{
		{"", "https://generativelanguage.googleapis.com/v1beta/models/m:generateContent"},
		{"https://proxy.test", "https://proxy.test/v1beta/models/m:generateContent"},
		{"https://proxy.test/v1beta", "https://proxy.test/v1beta/models/m:generateContent"},
		{"https://proxy.test/v1beta/", "https://proxy.test/v1beta/models/m:generateContent"},
		{"https://proxy.test/v1", "https://proxy.test/v1/models/m:generateContent"},
		{"https://proxy.test/api/v1", "https://proxy.test/api/v1/models/m:generateContent"},
	} {
		if got := adaptor.ChatURL(tc.base, "", "m", false); got != tc.want {
			t.Fatalf("ChatURL(%q) = %q, want %q", tc.base, got, tc.want)
		}
	}
	if got := adaptor.ChatURL("", "", "m", true); got != "https://generativelanguage.googleapis.com/v1beta/models/m:streamGenerateContent?alt=sse" {
		t.Fatalf("stream URL wrong: %s", got)
	}
}
