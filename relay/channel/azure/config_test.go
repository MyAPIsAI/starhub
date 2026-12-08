package azure

import "testing"

func TestConnectionValidation(t *testing.T) {
	for _, value := range []string{"", "2024-10-21", "2025-04-01-preview"} {
		if _, err := NormalizeAPIVersion(value); err != nil {
			t.Fatal(err)
		}
	}
	for _, value := range []string{"v1", "2025-13-01", "2025-02-30-preview", "2025-01-01&x=y", "2025-01-01\nx"} {
		if _, err := NormalizeAPIVersion(value); err == nil {
			t.Fatalf("accepted version %q", value)
		}
	}
	for _, value := range []string{"", "https://user:pass@x.test", "https://x.test?x=y", "https://x.test/openai/deployments/d/chat/completions", "https://x.test/openai/v1", "https://x.test/p/../x"} {
		if _, err := NormalizeBaseURL(value); err == nil {
			t.Fatalf("accepted base %q", value)
		}
	}
	if got, err := NormalizeBaseURL("https://X.test/proxy/openai/"); err != nil || got != "https://x.test/proxy" {
		t.Fatalf("normalization: %q %v", got, err)
	}
	for _, value := range []string{"../other", "a/b", "a?x", "..", ""} {
		if ValidateDeployment(value) == nil {
			t.Fatalf("accepted deployment %q", value)
		}
	}
}
