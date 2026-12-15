package vertex

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func serviceAccountJSON(t *testing.T, key *rsa.PrivateKey, email, project, region, tokenEndpoint string) string {
	t.Helper()
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	pemKey := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})
	payload := map[string]any{
		"project_id":     project,
		"private_key":    string(pemKey),
		"client_email":   email,
		"token_uri":      "https://oauth2.googleapis.com/token",
		"token_endpoint": tokenEndpoint,
	}
	if region != "" {
		payload["region"] = region
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestChatURL(t *testing.T) {
	// URL building only needs the project and region fields of the key.
	sa := func(project, region string) string {
		return `{"project_id":"` + project + `","private_key":"x","client_email":"sa@test.iam.gserviceaccount.com","region":"` + region + `"}`
	}
	adaptor := New()
	for _, tc := range []struct {
		base, key, want string
	}{
		{"", sa("proj-1", ""), "https://us-central1-aiplatform.googleapis.com/v1/projects/proj-1/locations/us-central1/publishers/google/models/m:generateContent"},
		{"", sa("proj-1", "europe-west4"), "https://europe-west4-aiplatform.googleapis.com/v1/projects/proj-1/locations/europe-west4/publishers/google/models/m:generateContent"},
		{"", sa("proj-1", "global"), "https://aiplatform.googleapis.com/v1/projects/proj-1/locations/global/publishers/google/models/m:generateContent"},
		{"", sa("proj-1", "us"), "https://aiplatform.us.rep.googleapis.com/v1/projects/proj-1/locations/us/publishers/google/models/m:generateContent"},
		{"https://proxy.test", sa("proj-1", ""), "https://proxy.test/v1/projects/proj-1/locations/us-central1/publishers/google/models/m:generateContent"},
		{"https://proxy.test/v1beta1", sa("proj-1", ""), "https://proxy.test/v1beta1/projects/proj-1/locations/us-central1/publishers/google/models/m:generateContent"},
	} {
		if got := adaptor.ChatURL(tc.base, tc.key, "m", false); got != tc.want {
			t.Fatalf("ChatURL(%q, %s) = %q, want %q", tc.base, tc.key, got, tc.want)
		}
	}
	streamURL := adaptor.ChatURL("", sa("proj-1", ""), "m", true)
	if !strings.HasSuffix(streamURL, "/models/m:streamGenerateContent?alt=sse") {
		t.Fatalf("stream URL wrong: %s", streamURL)
	}
}

func TestParseServiceAccount(t *testing.T) {
	if _, err := parseServiceAccount("not json"); err == nil {
		t.Fatal("invalid JSON accepted")
	}
	if _, err := parseServiceAccount(`{"project_id":"p"}`); err == nil {
		t.Fatal("missing fields accepted")
	}
	if _, err := parseServiceAccount(`{"project_id":"p","private_key":"k","client_email":"e"}`); err != nil {
		t.Fatalf("valid account rejected: %v", err)
	}
}

func TestPrepareRequestExchangesAndCachesToken(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	var exchanges atomic.Int32
	var lastAssertion atomic.Value
	tokenServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		exchanges.Add(1)
		if err := r.ParseForm(); err != nil {
			t.Errorf("token request form: %v", err)
		}
		if r.Form.Get("grant_type") != "urn:ietf:params:oauth:grant-type:jwt-bearer" {
			t.Errorf("grant_type wrong: %s", r.Form.Get("grant_type"))
		}
		lastAssertion.Store(r.Form.Get("assertion"))
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"access_token":"vertex-token","expires_in":3600}`))
	}))
	defer tokenServer.Close()
	account := serviceAccountJSON(t, key, "relay@test.iam.gserviceaccount.com", "proj-1", "us-central1", tokenServer.URL)

	adaptor := New()
	build := func() *http.Request {
		req, _ := http.NewRequest(http.MethodPost, "https://example.test/v1/x", nil)
		if err := adaptor.PrepareRequest(req, account, nil); err != nil {
			t.Fatalf("prepare request: %v", err)
		}
		return req
	}
	first := build()
	if got := first.Header.Get("Authorization"); got != "Bearer vertex-token" {
		t.Fatalf("bearer missing: %q", got)
	}
	// The token is cached: a second request does not exchange again.
	second := build()
	if second.Header.Get("Authorization") != "Bearer vertex-token" || exchanges.Load() != 1 {
		t.Fatalf("token not cached: header=%q exchanges=%d", second.Header.Get("Authorization"), exchanges.Load())
	}

	// The assertion is a verifiable RS256 JWT for the service account.
	assertion, _ := lastAssertion.Load().(string)
	parts := strings.Split(assertion, ".")
	if len(parts) != 3 {
		t.Fatalf("assertion is not a JWT: %s", assertion)
	}
	decode := func(s string) []byte {
		raw, err := base64.RawURLEncoding.DecodeString(s)
		if err != nil {
			t.Fatalf("JWT segment decode: %v", err)
		}
		return raw
	}
	var claims struct {
		Iss   string `json:"iss"`
		Scope string `json:"scope"`
		Aud   string `json:"aud"`
	}
	if err := json.Unmarshal(decode(parts[1]), &claims); err != nil {
		t.Fatalf("claims decode: %v", err)
	}
	if claims.Iss != "relay@test.iam.gserviceaccount.com" ||
		claims.Scope != "https://www.googleapis.com/auth/cloud-platform" ||
		claims.Aud != tokenServer.URL {
		t.Fatalf("claims wrong: %+v", claims)
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	signature := decode(parts[2])
	if err := rsa.VerifyPKCS1v15(&key.PublicKey, crypto.SHA256, digest[:], signature); err != nil {
		t.Fatalf("JWT signature invalid: %v", err)
	}
}

func TestAccessTokenRejectsBadKeys(t *testing.T) {
	if _, err := getAccessToken("not json"); err == nil {
		t.Fatal("invalid key accepted")
	}
	if _, err := getAccessToken(`{"project_id":"p","private_key":"-----BEGIN PRIVATE KEY-----\nZm9v\n-----END PRIVATE KEY-----","client_email":"e","token_endpoint":"http://127.0.0.1:1"}`); err == nil {
		t.Fatal("garbage private key accepted")
	}
}
