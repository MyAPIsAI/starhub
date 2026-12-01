package controller

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

// vertexServiceAccount builds a channel key: a real RSA service-account
// JSON whose token exchange points at the mock token server.
func vertexServiceAccount(t *testing.T, tokenEndpoint string) string {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	pemKey := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	raw, err := json.Marshal(map[string]any{
		"type":           "service_account",
		"project_id":     "proj-1",
		"private_key":    pemKey,
		"client_email":   "relay@proj-1.iam.gserviceaccount.com",
		"token_endpoint": tokenEndpoint,
	})
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// TestVertexNativeGeminiPassthrough covers a type-42 channel end to end:
// the service-account key is exchanged for an access token at the mock
// OAuth endpoint, the request hits the regional publisher URL with the
// bearer token, and the Gemini envelope passes through with attribution.
func TestVertexNativeGeminiPassthrough(t *testing.T) {
	newTestDB(t)
	var exchanges atomic.Int32
	tokenServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		exchanges.Add(1)
		if err := r.ParseForm(); err != nil || r.Form.Get("grant_type") != "urn:ietf:params:oauth:grant-type:jwt-bearer" || r.Form.Get("assertion") == "" {
			t.Errorf("token exchange form wrong: %v", r.Form)
			http.Error(w, "bad exchange", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"access_token":"vertex-token","expires_in":3600}`)
	}))
	defer tokenServer.Close()

	body := `{"contents":[{"parts":[{"text":"hello"}]}],"generationConfig":{"maxOutputTokens":16}}`
	response := `{"candidates":[{"content":{"role":"model","parts":[{"text":"hello"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":2}}`
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/projects/proj-1/locations/us-central1/publishers/google/models/gpt-4o:generateContent" {
			t.Errorf("vertex path unexpected: %s", r.URL.Path)
			http.Error(w, "wrong path", http.StatusNotFound)
			return
		}
		if r.Header.Get("Authorization") != "Bearer vertex-token" || r.Header.Get("x-goog-api-key") != "" {
			t.Errorf("vertex auth wrong: %v", r.Header)
		}
		sent, _ := io.ReadAll(r.Body)
		if string(sent) != body {
			t.Errorf("native body changed: %s", sent)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, response)
	}))
	defer upstream.Close()

	ch := &model.Channel{Name: "vertex", Type: channel.ChannelTypeVertex, Key: vertexServiceAccount(t, tokenServer.URL),
		BaseURL: upstream.URL, Models: "gpt-4o", Group: "default", Status: common.ChannelStatusEnabled, Weight: 1}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	user := newUser(t, "vertex-native", common.RoleUser, 1000000)
	token := mustToken(t, user.ID, 1000000)
	rec := httptest.NewRecorder()
	geminiTestHandler().ServeHTTP(rec, geminiTestRequest(token.PlaintextKey(), "/v1beta/models/gpt-4o:generateContent", body))
	if rec.Code != 200 || rec.Body.String() != response || exchanges.Load() != 1 {
		t.Fatalf("vertex relay lost: %d %s exchanges=%d", rec.Code, rec.Body, exchanges.Load())
	}
	logs, count, err := model.ListLogs(user.ID, 1, 10, "")
	if err != nil || count != 1 || logs[0].Model != "gpt-4o" || logs[0].PromptTokens != 10 || logs[0].CompletionTokens != 2 ||
		logs[0].Status != 1 || logs[0].ChannelID != ch.ID {
		t.Fatalf("vertex attribution lost: %d %+v %v", count, logs, err)
	}
	after, _ := model.GetUserByID(user.ID)
	if after.Quota >= user.Quota {
		t.Fatalf("vertex request was not charged: %d", after.Quota)
	}
}

// TestVertexOpenAIInboundConversion routes an OpenAI chat request to the
// vertex channel: the IR conversion produces the Gemini body and the
// response is re-serialized in the OpenAI wire format.
func TestVertexOpenAIInboundConversion(t *testing.T) {
	newTestDB(t)
	tokenServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"access_token":"vertex-token","expires_in":3600}`)
	}))
	defer tokenServer.Close()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/publishers/google/models/gpt-4o:generateContent") {
			t.Errorf("vertex path unexpected: %s", r.URL.Path)
			http.Error(w, "wrong path", http.StatusNotFound)
			return
		}
		sent, _ := io.ReadAll(r.Body)
		var req struct {
			Contents []struct {
				Role  string `json:"role"`
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"contents"`
		}
		if json.Unmarshal(sent, &req) != nil || len(req.Contents) != 1 || req.Contents[0].Role != "user" || req.Contents[0].Parts[0].Text != "hello" {
			t.Errorf("converted vertex body wrong: %s", sent)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"candidates":[{"content":{"role":"model","parts":[{"text":"Hi"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":11,"candidatesTokenCount":7}}`)
	}))
	defer upstream.Close()

	ch := &model.Channel{Name: "vertex-openai", Type: channel.ChannelTypeVertex, Key: vertexServiceAccount(t, tokenServer.URL),
		BaseURL: upstream.URL, Models: "gpt-4o", Group: "default", Status: common.ChannelStatusEnabled, Weight: 1}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	user := newUser(t, "vertex-openai", common.RoleUser, 1000000)
	token := mustToken(t, user.ID, 1000000)
	handler := middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat)))
	r := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}],"max_tokens":16}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, r)
	var resp struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
			FinishReason string `json:"finish_reason"`
		} `json:"choices"`
		Usage *struct {
			PromptTokens     int64 `json:"prompt_tokens"`
			CompletionTokens int64 `json:"completion_tokens"`
		} `json:"usage"`
	}
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &resp) != nil || len(resp.Choices) != 1 ||
		resp.Choices[0].Message.Content != "Hi" || resp.Choices[0].FinishReason != "stop" ||
		resp.Usage == nil || resp.Usage.PromptTokens != 11 || resp.Usage.CompletionTokens != 7 {
		t.Fatalf("openai envelope lost: %d %s", rec.Code, rec.Body)
	}
	logs, count, err := model.ListLogs(user.ID, 1, 10, "")
	if err != nil || count != 1 || logs[0].PromptTokens != 11 || logs[0].CompletionTokens != 7 || logs[0].Status != 1 {
		t.Fatalf("conversion attribution lost: %d %+v %v", count, logs, err)
	}
}
