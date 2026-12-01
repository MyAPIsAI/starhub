// Package vertex implements the Google Vertex AI channel adaptor. The wire
// format is the same generateContent protobuf JSON as the AI Studio Gemini
// adaptor (bodies pass through byte-faithfully and the Gemini DTO code is
// reused through embedding), but the endpoint is a regional aiplatform URL
// and the auth is an OAuth2 access token minted from a service-account key
// (RS256 JWT exchanged at Google's token endpoint, cached until expiry).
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
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"starhub/relay/channel"
	"starhub/relay/channel/gemini"
	"starhub/relay/dto"
)

// Adaptor embeds the Gemini adaptor: every generateContent body, response
// and IR conversion is shared, only the endpoint and the auth differ.
type Adaptor struct {
	gemini.Adaptor
}

// New returns the stateless Vertex adaptor.
func New() *Adaptor { return &Adaptor{} }

func (Adaptor) Name() string { return "vertex" }

func (Adaptor) NativeInboundFormat() dto.InboundFormat { return dto.InboundGemini }

// ChatURL builds the regional publisher model endpoint. The channel key is
// the service-account JSON: the project and region come from it.
func (Adaptor) ChatURL(baseURL, apiKey, model string, stream bool) string {
	action := "generateContent"
	if stream {
		action = "streamGenerateContent?alt=sse"
	}
	return buildModelURL(baseURL, apiKey, model, action)
}

// ModeURLForModel opts out of every converted mode for now: the Vertex
// embedding and image endpoints differ from the AI Studio paths.
func (Adaptor) ModeURLForModel(baseURL, model string, mode channel.RelayMode) (string, error) {
	return "", channel.ErrUnsupportedMode
}

// PrepareRequest exchanges the service-account key for an access token and
// installs it as the bearer credential.
func (Adaptor) PrepareRequest(req *http.Request, apiKey string, _ []byte) error {
	token, err := getAccessToken(apiKey)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	return nil
}

// serviceAccount is the channel key: Google's service-account JSON plus an
// optional StarHub "region" field (default us-central1). The
// token_endpoint field routes the OAuth exchange elsewhere (tests and
// private endpoints); empty means Google.
type serviceAccount struct {
	ProjectID     string `json:"project_id"`
	PrivateKey    string `json:"private_key"`
	ClientEmail   string `json:"client_email"`
	Region        string `json:"region"`
	TokenEndpoint string `json:"token_endpoint"`
}

func parseServiceAccount(apiKey string) (*serviceAccount, error) {
	var account serviceAccount
	if err := json.Unmarshal([]byte(apiKey), &account); err != nil {
		return nil, fmt.Errorf("vertex channel key must be service-account JSON: %w", err)
	}
	if account.ProjectID == "" || account.PrivateKey == "" || account.ClientEmail == "" {
		return nil, errors.New("vertex service account requires project_id, private_key and client_email")
	}
	return &account, nil
}

// normalizeRegion applies the documented host rules: the multi-regions us
// and eu live on their own replication hosts, everything else is regional.
func normalizeRegion(region string) string {
	region = strings.TrimSpace(strings.ToLower(region))
	if region == "" {
		return "us-central1"
	}
	return region
}

func regionHost(region string) string {
	switch region {
	case "global":
		return "aiplatform.googleapis.com"
	case "us", "eu":
		return "aiplatform." + region + ".rep.googleapis.com"
	}
	return region + "-aiplatform.googleapis.com"
}

// buildModelURL assembles .../v1/projects/{project}/locations/{region}/
// publishers/google/models/{model}:{action}. A channel base URL replaces
// the host root (proxy or private endpoint); v1 is appended unless the
// base already pins a version.
func buildModelURL(baseURL, apiKey, model, action string) string {
	account, err := parseServiceAccount(apiKey)
	if err != nil {
		// URL building must not fail: the prepare step reports the error.
		account = &serviceAccount{}
	}
	region := normalizeRegion(account.Region)
	root := ""
	if base := strings.TrimRight(strings.TrimSpace(baseURL), "/"); base != "" {
		if strings.HasSuffix(base, "/v1") || strings.HasSuffix(base, "/v1beta1") {
			root = base
		} else {
			root = base + "/v1"
		}
	} else {
		root = "https://" + regionHost(region) + "/v1"
	}
	if account.ProjectID == "" {
		return root + "/publishers/google/models/" + model + ":" + action
	}
	return root + "/projects/" + account.ProjectID + "/locations/" + region + "/publishers/google/models/" + model + ":" + action
}

// accessTokenRefreshMargin is how long before Google's expiry a cached
// token is replaced, so a request never starts with one about to expire.
const accessTokenRefreshMargin = 5 * time.Minute

// credentialState caches one service account: the parsed key plus its
// live access token. The map key is the SHA-256 of the raw channel key so
// a replaced service-account key never reuses the old token.
type credentialState struct {
	mu        sync.Mutex
	account   serviceAccount
	token     string
	expiresAt time.Time
}

var credentials sync.Map // [32]byte sha256 -> *credentialState

// defaultTokenEndpoint is Google's OAuth2 token endpoint.
const defaultTokenEndpoint = "https://oauth2.googleapis.com/token"

// endpoint returns the token exchange endpoint of the account.
func (account *serviceAccount) endpoint() string {
	if account.TokenEndpoint != "" {
		return account.TokenEndpoint
	}
	return defaultTokenEndpoint
}

// tokenClient exchanges JWTs; token calls happen about once per hour per key.
var tokenClient = &http.Client{Timeout: 15 * time.Second}

func credentialKey(apiKey string) [32]byte {
	return sha256.Sum256([]byte(apiKey))
}

func getAccessToken(apiKey string) (string, error) {
	hash := credentialKey(apiKey)
	value, _ := credentials.LoadOrStore(hash, &credentialState{})
	state := value.(*credentialState)
	state.mu.Lock()
	defer state.mu.Unlock()
	if state.token != "" && time.Now().Before(state.expiresAt) {
		return state.token, nil
	}
	if state.account.ClientEmail == "" {
		account, err := parseServiceAccount(apiKey)
		if err != nil {
			return "", err
		}
		state.account = *account
	}
	signed, err := signJWT(&state.account)
	if err != nil {
		return "", err
	}
	token, lifetime, err := exchangeJWT(signed, state.account.endpoint())
	if err != nil {
		return "", err
	}
	state.token = token
	state.expiresAt = time.Now().Add(lifetime - accessTokenRefreshMargin)
	return token, nil
}

// signJWT builds the service-account assertion: an RS256 JWT with the
// cloud-platform scope, valid for the exchange window.
func signJWT(account *serviceAccount) (string, error) {
	pemKey := strings.ReplaceAll(account.PrivateKey, "\\n", "\n")
	block, _ := pem.Decode([]byte(pemKey))
	if block == nil {
		return "", errors.New("vertex private key is not a PEM block")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return "", fmt.Errorf("vertex private key is not PKCS8: %w", err)
	}
	rsaKey, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return "", errors.New("vertex private key is not RSA")
	}
	now := time.Now()
	header := `{"alg":"RS256","typ":"JWT"}`
	claims := fmt.Sprintf(`{"iss":%q,"scope":"https://www.googleapis.com/auth/cloud-platform","aud":%q,"iat":%d,"exp":%d}`,
		account.ClientEmail, account.endpoint(), now.Unix(), now.Add(35*time.Minute).Unix())
	signingInput := base64URL([]byte(header)) + "." + base64URL([]byte(claims))
	digest := sha256.Sum256([]byte(signingInput))
	signature, err := rsa.SignPKCS1v15(rand.Reader, rsaKey, crypto.SHA256, digest[:])
	if err != nil {
		return "", err
	}
	return signingInput + "." + base64URL(signature), nil
}

// exchangeJWT trades the signed assertion for an access token. Without an
// expires_in field the token is assumed to last one hour, Google's
// documented lifetime.
func exchangeJWT(signed, endpoint string) (string, time.Duration, error) {
	resp, err := tokenClient.PostForm(endpoint, url.Values{
		"grant_type": {"urn:ietf:params:oauth:grant-type:jwt-bearer"},
		"assertion":  {signed},
	})
	if err != nil {
		return "", 0, fmt.Errorf("vertex token exchange failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", 0, err
	}
	var result struct {
		AccessToken string  `json:"access_token"`
		ExpiresIn   float64 `json:"expires_in"`
		Error       string  `json:"error_description"`
	}
	if err := json.Unmarshal(body, &result); err != nil {
		return "", 0, fmt.Errorf("vertex token response is not JSON: %w", err)
	}
	if result.AccessToken == "" {
		message := result.Error
		if message == "" {
			message = strings.TrimSpace(string(body))
		}
		return "", 0, fmt.Errorf("vertex token exchange denied: %s", message)
	}
	lifetime := time.Hour
	if result.ExpiresIn > 0 {
		lifetime = time.Duration(result.ExpiresIn * float64(time.Second))
	}
	return result.AccessToken, lifetime, nil
}

func base64URL(data []byte) string {
	return base64.RawURLEncoding.EncodeToString(data)
}
