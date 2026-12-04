package controller

import (
	"encoding/json"
	"fmt"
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
	"starhub/setting"
)

func geminiTestHandler() http.Handler {
	return middleware.TokenAuth(middleware.Distribute(dto.InboundGemini)(http.HandlerFunc(RelayGemini)))
}

func geminiTestRequest(key, path, body string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("x-goog-api-key", key)
	return r
}

func TestGeminiNativeRelayPreservesWireAndAttribution(t *testing.T) {
	for _, requested := range []string{"gpt-4o", "myapis-auto", "veyra-auto"} {
		for _, stream := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/stream=%t", requested, stream), func(t *testing.T) {
				newTestDB(t)
				body := `{"contents":[{"parts":[{"text":"hello"}]}],"generationConfig":{"maxOutputTokens":16},"extension":9007199254740993}`
				response := `{"candidates":[{"content":{"role":"model","parts":[{"text":"hello"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":2,"thoughtsTokenCount":3,"cachedContentTokenCount":4},"extension":9007199254740993}`
				contentType := "application/json"
				method := "generateContent"
				if stream {
					method, contentType = "streamGenerateContent?alt=sse", "text/event-stream"
					response = ": keepalive\r\nid: 9007199254740993\r\nretry: 1\r\ndata: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hi\"}]}}],\"usageMetadata\":{\"promptTokenCount\":5,\"candidatesTokenCount\":1}}\r\n\r\ndata: " + response + "\n\n"
				}
				var calls atomic.Int32
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					calls.Add(1)
					sent, _ := io.ReadAll(r.Body)
					if r.URL.RequestURI() != "/v1beta/models/gpt-4o:"+method || string(sent) != body || r.Header.Get("x-goog-api-key") != "supplier-key" || r.Header.Get("Authorization") != "" {
						t.Errorf("native request changed: %s %s %v", r.URL, sent, r.Header)
					}
					w.Header().Set("Content-Type", contentType)
					_, _ = io.WriteString(w, response)
				}))
				defer upstream.Close()
				responsesTestChannel(t, upstream.URL+"/v1beta/", channel.ChannelTypeGemini)
				if err := model.UpsertModelMeta(&model.ModelMeta{Model: "gpt-4o", Tags: "gemini"}); err != nil {
					t.Fatal(err)
				}
				user := newUser(t, "gemini-native", common.RoleUser, 1000000)
				token := mustToken(t, user.ID, 1000000)
				rec := httptest.NewRecorder()
				geminiTestHandler().ServeHTTP(rec, geminiTestRequest(token.PlaintextKey(), "/v1beta/models/"+requested+":"+method, body))
				logs, count, err := model.ListLogs(user.ID, 1, 10, "")
				if rec.Code != 200 || rec.Body.String() != response || calls.Load() != 1 || err != nil || count != 1 {
					t.Fatalf("native response corrupted or repeated: %d %s calls=%d logs=%+v %v", rec.Code, rec.Body, calls.Load(), logs, err)
				}
				entry := logs[0]
				after, _ := model.GetUserByID(user.ID)
				if entry.RequestedModel != requested || entry.Model != "gpt-4o" || entry.Protocol != "Gemini" || entry.PromptTokens != 10 || entry.CompletionTokens != 5 || entry.Status != 1 || after.Quota != user.Quota-entry.Quota || after.UsedQuota != entry.Quota {
					t.Fatalf("native attribution or charge lost: %+v user=%+v", entry, after)
				}
			})
		}
	}
}

func TestGeminiNativeOutcomesAndUsageFallback(t *testing.T) {
	for _, tc := range []struct {
		name, response string
		stream         bool
		input, output  int64
		status         int
		interrupted    bool
	}{
		{"zero", `{"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":0,"candidatesTokenCount":0}}`, false, 0, 0, 1, false},
		{"text fallback", `{"candidates":[{"content":{"parts":[{"text":"12345678"}]},"finishReason":"STOP"}]}`, false, 2, 2, 1, false},
		{"blocked measured", `{"promptFeedback":{"blockReason":"SAFETY"},"usageMetadata":{"promptTokenCount":3}}`, false, 3, 0, 2, false},
		{"length", `{"candidates":[{"finishReason":"MAX_TOKENS"}],"usageMetadata":{"promptTokenCount":3,"candidatesTokenCount":1}}`, false, 3, 1, 1, false},
		{"broken SSE", "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"12345678\"}]}}]}\n\n", true, 2, 2, 2, true},
		{"final usage after finish", "data: {\"candidates\":[{\"finishReason\":\"STOP\"}]}\n\ndata: {\"usageMetadata\":{\"promptTokenCount\":3,\"candidatesTokenCount\":1}}\n\n", true, 3, 1, 1, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			var calls atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				ct := "application/json"
				if tc.stream {
					ct = "text/event-stream"
				}
				w.Header().Set("Content-Type", ct)
				_, _ = io.WriteString(w, tc.response)
			}))
			defer upstream.Close()
			responsesTestChannel(t, upstream.URL, channel.ChannelTypeGemini)
			responsesTestChannel(t, upstream.URL, channel.ChannelTypeGemini)
			user := newUser(t, "gemini-outcome", common.RoleUser, 1000000)
			token := mustToken(t, user.ID, 1000000)
			path := "/v1beta/models/gpt-4o:generateContent"
			if tc.stream {
				path = "/v1beta/models/gpt-4o:streamGenerateContent?alt=sse"
			}
			rec := httptest.NewRecorder()
			geminiTestHandler().ServeHTTP(rec, geminiTestRequest(token.PlaintextKey(), path, `{"contents":[{"parts":[{"text":"12345678"}]}],"generationConfig":{"maxOutputTokens":16}}`))
			logs, count, err := model.ListLogs(user.ID, 1, 10, "")
			wireMatches := rec.Body.String() == tc.response
			if tc.interrupted {
				wireMatches = strings.HasPrefix(rec.Body.String(), tc.response) && strings.Count(rec.Body.String(), `"status":"UNAVAILABLE"`) == 1
			}
			if rec.Code != 200 || !wireMatches || calls.Load() != 1 || err != nil || count != 1 || logs[0].PromptTokens != tc.input || logs[0].CompletionTokens != tc.output || logs[0].Status != tc.status {
				t.Fatalf("outcome lost: %d %s calls=%d logs=%+v %v", rec.Code, rec.Body, calls.Load(), logs, err)
			}
		})
	}
}

func TestGeminiNativeRejectsBeforeCharge(t *testing.T) {
	for _, tc := range []struct {
		name, path, body string
		kind, status     int
		logs             int
	}{
		// OpenAI channels now serve native Gemini requests through the IR
		// conversion, so the pre-charge rejection is reserved for models
		// without any channel (503, nothing charged or logged).
		{"no channel", "gpt-4o:generateContent", `{"contents":[{"parts":[{"text":"x"}]}]}`, 0, 503, 0},
		{"missing contents", "gpt-4o:generateContent", `{}`, channel.ChannelTypeGemini, 400, 0},
		{"excess output", "gpt-4o:generateContent", `{"contents":[{"parts":[{"text":"x"}]}],"generationConfig":{"maxOutputTokens":100001}}`, channel.ChannelTypeGemini, 400, 0},
		{"stream array", "gpt-4o:streamGenerateContent", `{"contents":[{"parts":[{"text":"x"}]}]}`, channel.ChannelTypeGemini, 400, 0},
		{"unsupported method", "gpt-4o:countTokens", `{"contents":[{"parts":[{"text":"x"}]}]}`, channel.ChannelTypeGemini, 400, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			if tc.kind != 0 {
				responsesTestChannel(t, "http://127.0.0.1:1", tc.kind)
			}
			user := newUser(t, "gemini-rejected", common.RoleUser, 1000000)
			token := mustToken(t, user.ID, 1000000)
			rec := httptest.NewRecorder()
			geminiTestHandler().ServeHTTP(rec, geminiTestRequest(token.PlaintextKey(), "/v1beta/models/"+tc.path, tc.body))
			var body struct {
				Error struct {
					Code int `json:"code"`
				} `json:"error"`
			}
			err := json.Unmarshal(rec.Body.Bytes(), &body)
			after, _ := model.GetUserByID(user.ID)
			count, _ := model.CountLogs(user.ID)
			if rec.Code != tc.status || err != nil || body.Error.Code != tc.status || after.Quota != user.Quota || count != int64(tc.logs) {
				t.Fatalf("rejection failed: %d %s user=%+v logs=%d err=%v", rec.Code, rec.Body, after, count, err)
			}
		})
	}
}

// TestGeminiEmbeddingsViaGeminiChannel covers the converted embeddings
// mode: the OpenAI /v1/embeddings body becomes a batchEmbedContents call and
// the Gemini response comes back in the OpenAI wire format (usage included).
func TestGeminiEmbeddingsViaGeminiChannel(t *testing.T) {
	newTestDB(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1beta/models/text-embedding-004:batchEmbedContents" || r.Header.Get("x-goog-api-key") != "supplier-key" {
			t.Errorf("embedding request unexpected: %s %v", r.URL.Path, r.Header)
		}
		sent, _ := io.ReadAll(r.Body)
		var req struct {
			Requests []struct {
				Model   string `json:"model"`
				Content struct {
					Parts []struct {
						Text string `json:"text"`
					} `json:"parts"`
				} `json:"content"`
			} `json:"requests"`
		}
		if err := json.Unmarshal(sent, &req); err != nil || len(req.Requests) != 2 ||
			req.Requests[0].Model != "models/text-embedding-004" || req.Requests[0].Content.Parts[0].Text != "Hello" ||
			req.Requests[1].Content.Parts[0].Text != "World" {
			t.Errorf("converted embedding body wrong: %s", sent)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"embeddings":[{"values":[0.1,0.2]},{"values":[0.3,0.4]}],"usageMetadata":{"promptTokenCount":12,"totalTokenCount":12}}`)
	}))
	defer upstream.Close()
	if err := model.InsertChannel(&model.Channel{Name: "gemini-embed", Type: channel.ChannelTypeGemini, Key: "supplier-key",
		BaseURL: upstream.URL, Models: "text-embedding-004", Group: "default", Status: common.ChannelStatusEnabled, Weight: 1}); err != nil {
		t.Fatal(err)
	}
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: "text-embedding-004", Tags: "embedding"}); err != nil {
		t.Fatal(err)
	}
	user := newUser(t, "gemini-embed", common.RoleUser, 1000000)
	token := mustToken(t, user.ID, 1000000)
	handler := middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayEmbeddings)))
	r := httptest.NewRequest(http.MethodPost, "/v1/embeddings", strings.NewReader(`{"model":"text-embedding-004","input":["Hello","World"]}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, r)
	var resp struct {
		Object string `json:"object"`
		Data   []struct {
			Object    string    `json:"object"`
			Embedding []float64 `json:"embedding"`
			Index     int       `json:"index"`
		} `json:"data"`
		Usage *struct {
			PromptTokens int64 `json:"prompt_tokens"`
		} `json:"usage"`
	}
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &resp) != nil || len(resp.Data) != 2 ||
		resp.Data[1].Index != 1 || len(resp.Data[1].Embedding) != 2 || resp.Usage == nil || resp.Usage.PromptTokens != 12 {
		t.Fatalf("openai embedding envelope lost: %d %s", rec.Code, rec.Body)
	}
	logs, count, err := model.ListLogs(user.ID, 1, 10, "text-embedding-004")
	if err != nil || count != 1 || logs[0].PromptTokens != 12 || logs[0].CompletionTokens != 0 || logs[0].Status != 1 {
		t.Fatalf("embedding attribution lost: %d %+v %v", count, logs, err)
	}
	after, _ := model.GetUserByID(user.ID)
	if after.Quota >= user.Quota {
		t.Fatalf("embedding request was not charged: %d", after.Quota)
	}
}

// TestImagenViaGeminiChannel covers the converted image mode: the OpenAI
// /v1/images/generations body becomes an Imagen :predict call and the
// predictions come back as b64_json entries (per-image billing intact).
func TestImagenViaGeminiChannel(t *testing.T) {
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC"
	for _, tc := range []struct {
		name, request string
		sampleCount   int
		images        []string
		delivered     int
	}{
		{"explicit n", `{"model":"imagen-4.0-generate-001","prompt":"a cat","n":2}`, 2, []string{png, png}, 2},
		{"default count", `{"model":"imagen-4.0-generate-001","prompt":"a cat"}`, 4, []string{png, png, png, png}, 4},
		{"mixed predictions", `{"model":"imagen-4.0-generate-001","prompt":"a cat","n":2}`, 2, []string{"QUJD", png}, 1},
		{"no valid images", `{"model":"imagen-4.0-generate-001","prompt":"a cat","n":2}`, 2, []string{"QUJD", "!!!"}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			if err := setting.UpdatePricing(setting.OptionKeyModelPrice, `{"imagen-4.0-generate-001":0.04}`); err != nil {
				t.Fatal(err)
			}
			previous := upstreamHTTPClient
			t.Cleanup(func() { upstreamHTTPClient = previous })
			sends := 0
			upstreamHTTPClient = &http.Client{Transport: geminiTestTransport(func(r *http.Request) (*http.Response, error) {
				sends++
				if r.URL.Path != "/v1beta/models/imagen-4.0-generate-001:predict" {
					t.Errorf("imagen path unexpected: %s", r.URL.Path)
				}
				sent, _ := io.ReadAll(r.Body)
				var req struct {
					Instances []struct {
						Prompt string `json:"prompt"`
					} `json:"instances"`
					Parameters struct {
						SampleCount int    `json:"sampleCount"`
						AspectRatio string `json:"aspectRatio"`
					} `json:"parameters"`
				}
				if err := json.Unmarshal(sent, &req); err != nil || len(req.Instances) != 1 ||
					req.Instances[0].Prompt != "a cat" || req.Parameters.SampleCount != tc.sampleCount || req.Parameters.AspectRatio != "1:1" {
					t.Errorf("converted imagen body wrong: %s", sent)
				}
				predictions := make([]map[string]string, 0, len(tc.images))
				for _, image := range tc.images {
					predictions = append(predictions, map[string]string{"bytesBase64Encoded": image})
				}
				w := httptest.NewRecorder()
				w.Header().Set("Content-Type", "application/json")
				if err := json.NewEncoder(w).Encode(map[string]any{"predictions": predictions}); err != nil {
					return nil, err
				}
				return w.Result(), nil
			})}
			if err := model.InsertChannel(&model.Channel{Name: "imagen-cross", Type: channel.ChannelTypeGemini, Key: "supplier-key",
				BaseURL: "https://provider.invalid", Models: "imagen-4.0-generate-001", Group: "default", Status: common.ChannelStatusEnabled, Weight: 1}); err != nil {
				t.Fatal(err)
			}
			if err := model.UpsertModelMeta(&model.ModelMeta{Model: "imagen-4.0-generate-001", Tags: "image"}); err != nil {
				t.Fatal(err)
			}
			user := newUser(t, "imagen-cross", common.RoleUser, 1000000)
			token := mustToken(t, user.ID, 1000000)
			handler := middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayImageGenerations)))
			r := httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(tc.request))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, r)
			var resp struct {
				Data []struct {
					B64 string `json:"b64_json"`
				} `json:"data"`
			}
			status := 1
			if tc.delivered == 0 {
				status = 2
				if sends != 1 || rec.Code != 502 || !strings.Contains(rec.Body.String(), `"error"`) {
					t.Fatalf("invalid predictions: %d %s sends=%d", rec.Code, rec.Body, sends)
				}
			} else if sends != 1 || rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &resp) != nil || len(resp.Data) != tc.delivered || resp.Data[0].B64 != png {
				t.Fatalf("imagen images lost: %d %s", rec.Code, rec.Body)
			}
			charge := int64(tc.delivered) * 20000
			logs, count, err := model.ListLogs(user.ID, 1, 10, "imagen-4.0-generate-001")
			if err != nil || count != 1 || logs[0].Quota != charge || logs[0].Status != status {
				t.Fatalf("imagen billing lost: %d %+v %v", count, logs, err)
			}
			after, _ := model.GetUserByID(user.ID)
			if after.Quota != user.Quota-charge {
				t.Fatalf("imagen charge wrong: after=%d want %d", after.Quota, user.Quota-charge)
			}
		})
	}
}

// TestGeminiCrossProtocolStreamedToolCalls covers streamed tool invocations
// across the conversion matrix: the fragments survive as complete Gemini
// functionCall parts (the fidelity gate was lifted with the IR tool delta
// events).
func TestGeminiCrossProtocolStreamedToolCalls(t *testing.T) {
	newTestDB(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Errorf("upstream path unexpected: %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w,
			"data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\",\"function\":{\"name\":\"lookup\",\"arguments\":\"{\\\"q\\\":\"}}]}}]}\n\n"+
				"data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\"cat\\\"}\"}}]}}]}\n\n"+
				"data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"tool_calls\"}],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":3}}\n\n"+
				"data: [DONE]\n\n")
	}))
	defer upstream.Close()
	responsesTestChannel(t, upstream.URL, channel.ChannelTypeOpenAI)
	user := newUser(t, "gemini-tool-stream", common.RoleUser, 1000000)
	token := mustToken(t, user.ID, 1000000)
	body := `{"contents":[{"role":"user","parts":[{"text":"find a cat"}]}],"tools":[{"functionDeclarations":[{"name":"lookup"}]}],"generationConfig":{"maxOutputTokens":64}}`
	rec := httptest.NewRecorder()
	geminiTestHandler().ServeHTTP(rec, geminiTestRequest(token.PlaintextKey(), "/v1beta/models/gpt-4o:streamGenerateContent?alt=sse", body))
	out := rec.Body.String()
	if rec.Code != 200 || !strings.Contains(rec.Header().Get("Content-Type"), "text/event-stream") {
		t.Fatalf("stream relay failed: %d %s", rec.Code, out)
	}
	if !strings.Contains(out, `"functionCall":{"args":{"q":"cat"},"id":"call_1","name":"lookup"}`) {
		t.Fatalf("streamed tool call lost: %s", out)
	}
	if !strings.Contains(out, `"finishReason":"STOP"`) || strings.Contains(out, "[DONE]") {
		t.Fatalf("terminal frame wrong: %s", out)
	}
	logs, count, err := model.ListLogs(user.ID, 1, 10, "")
	if err != nil || count != 1 || logs[0].PromptTokens != 9 || logs[0].CompletionTokens != 3 || logs[0].Status != 1 {
		t.Fatalf("streamed tool call attribution lost: %d %+v %v", count, logs, err)
	}
}

// TestOpenAIInboundStreamedToolCallsFromGemini covers the reverse
// direction: an OpenAI stream client receives tool_call deltas when the
// upstream is a Gemini channel streaming functionCall parts.
func TestOpenAIInboundStreamedToolCallsFromGemini(t *testing.T) {
	newTestDB(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1beta/models/gpt-4o:streamGenerateContent" {
			t.Errorf("upstream path unexpected: %s %s", r.URL.Path, r.URL.RawQuery)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w,
			"data: {\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"functionCall\":{\"name\":\"lookup\",\"args\":{\"q\":\"cat\"}}}]},\"index\":0}]}\n\n"+
				"data: {\"candidates\":[{\"finishReason\":\"STOP\",\"index\":0}],\"usageMetadata\":{\"promptTokenCount\":7,\"candidatesTokenCount\":2}}\n\n")
	}))
	defer upstream.Close()
	responsesTestChannel(t, upstream.URL, channel.ChannelTypeGemini)
	user := newUser(t, "openai-tool-stream", common.RoleUser, 1000000)
	token := mustToken(t, user.ID, 1000000)
	handler := middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat)))
	r := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(
		`{"model":"gpt-4o","messages":[{"role":"user","content":"find a cat"}],"tools":[{"type":"function","function":{"name":"lookup","parameters":{"type":"object"}}}],"stream":true}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, r)
	out := rec.Body.String()
	if rec.Code != 200 || !strings.Contains(rec.Header().Get("Content-Type"), "text/event-stream") {
		t.Fatalf("stream relay failed: %d %s", rec.Code, out)
	}
	if !strings.Contains(out, `"tool_calls":[{"function":{"arguments":"{\"q\":\"cat\"}","name":"lookup"},"id":"call_starhub_gemini_0","index":0`) {
		t.Fatalf("tool_call deltas lost: %s", out)
	}
	if !strings.Contains(out, `"finish_reason":"tool_calls"`) || !strings.Contains(out, "data: [DONE]") {
		t.Fatalf("terminal frame wrong: %s", out)
	}
	logs, count, err := model.ListLogs(user.ID, 1, 10, "")
	if err != nil || count != 1 || logs[0].PromptTokens != 7 || logs[0].CompletionTokens != 2 || logs[0].Status != 1 {
		t.Fatalf("reverse stream attribution lost: %d %+v %v", count, logs, err)
	}
}

// TestGeminiCrossProtocolRelay covers the P3.2 matrix for native Gemini
// inbound: non-gemini channels answer with IR-converted requests and
// Gemini-format responses (usage and attribution preserved).
func TestGeminiCrossProtocolRelay(t *testing.T) {
	t.Run("openai channel non-stream", func(t *testing.T) {
		newTestDB(t)
		var calls atomic.Int32
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			sent, _ := io.ReadAll(r.Body)
			var req struct {
				Model    string `json:"model"`
				Messages []struct {
					Role    string          `json:"role"`
					Content json.RawMessage `json:"content"`
				} `json:"messages"`
			}
			if err := json.Unmarshal(sent, &req); err != nil {
				t.Errorf("converted body is not JSON: %s", sent)
			}
			if r.URL.Path != "/v1/chat/completions" || req.Model != "gpt-4o" || string(req.Messages[0].Content) != `"hello"` {
				t.Errorf("converted request unexpected: %s %s", r.URL.Path, sent)
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"id":"chatcmpl-1","model":"gpt-4o","choices":[{"message":{"role":"assistant","content":"Hi"},"finish_reason":"stop"}],"usage":{"prompt_tokens":11,"completion_tokens":7}}`)
		}))
		defer upstream.Close()
		responsesTestChannel(t, upstream.URL, channel.ChannelTypeOpenAI)
		user := newUser(t, "gemini-cross", common.RoleUser, 1000000)
		token := mustToken(t, user.ID, 1000000)
		rec := httptest.NewRecorder()
		geminiTestHandler().ServeHTTP(rec, geminiTestRequest(token.PlaintextKey(), "/v1beta/models/gpt-4o:generateContent",
			`{"contents":[{"role":"user","parts":[{"text":"hello"}]}],"generationConfig":{"maxOutputTokens":16,"temperature":0.7}}`))
		var resp struct {
			Candidates []struct {
				Content struct {
					Parts []struct {
						Text string `json:"text"`
					} `json:"parts"`
				} `json:"content"`
				FinishReason string `json:"finishReason"`
			} `json:"candidates"`
			UsageMetadata *struct {
				Prompt     int64 `json:"promptTokenCount"`
				Candidates int64 `json:"candidatesTokenCount"`
			} `json:"usageMetadata"`
		}
		if rec.Code != 200 || calls.Load() != 1 || json.Unmarshal(rec.Body.Bytes(), &resp) != nil ||
			len(resp.Candidates) != 1 || len(resp.Candidates[0].Content.Parts) != 1 || resp.Candidates[0].Content.Parts[0].Text != "Hi" ||
			resp.Candidates[0].FinishReason != "STOP" || resp.UsageMetadata == nil || resp.UsageMetadata.Prompt != 11 || resp.UsageMetadata.Candidates != 7 {
			t.Fatalf("gemini envelope lost: %d %s", rec.Code, rec.Body)
		}
		logs, count, err := model.ListLogs(user.ID, 1, 10, "")
		if err != nil || count != 1 || logs[0].PromptTokens != 11 || logs[0].CompletionTokens != 7 || logs[0].Status != 1 || logs[0].Protocol != "Gemini" {
			t.Fatalf("cross-protocol attribution lost: %d %+v %v", count, logs, err)
		}
		after, _ := model.GetUserByID(user.ID)
		if common.QuotaMoney(after.Quota, after.QuotaRemainderNano).Int64() != common.QuotaMoney(user.Quota, user.QuotaRemainderNano).Int64()-common.QuotaMoney(logs[0].Quota, logs[0].QuotaRemainderNano).Int64() {
			t.Fatalf("cross-protocol charge lost: before=%d after=%d quota=%d", user.Quota, after.Quota, logs[0].Quota)
		}
	})

	t.Run("openai channel stream", func(t *testing.T) {
		newTestDB(t)
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"Hi\"}}]}\n\n"+
				"data: {\"choices\":[{\"delta\":{\"content\":\"!\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":11,\"completion_tokens\":2}}\n\n"+
				"data: [DONE]\n\n")
		}))
		defer upstream.Close()
		responsesTestChannel(t, upstream.URL, channel.ChannelTypeOpenAI)
		user := newUser(t, "gemini-cross-stream", common.RoleUser, 1000000)
		token := mustToken(t, user.ID, 1000000)
		rec := httptest.NewRecorder()
		geminiTestHandler().ServeHTTP(rec, geminiTestRequest(token.PlaintextKey(), "/v1beta/models/gpt-4o:streamGenerateContent?alt=sse",
			`{"contents":[{"role":"user","parts":[{"text":"hello"}]}],"generationConfig":{"maxOutputTokens":16}}`))
		body := rec.Body.String()
		if rec.Code != 200 || !strings.Contains(rec.Header().Get("Content-Type"), "text/event-stream") ||
			!strings.Contains(body, `"text":"Hi"`) || !strings.Contains(body, `"text":"!"`) ||
			!strings.Contains(body, `"finishReason":"STOP"`) || strings.Contains(body, "[DONE]") {
			t.Fatalf("gemini stream envelope lost: %d %s", rec.Code, body)
		}
		logs, count, err := model.ListLogs(user.ID, 1, 10, "")
		if err != nil || count != 1 || logs[0].PromptTokens != 11 || logs[0].CompletionTokens != 2 || logs[0].Status != 1 {
			t.Fatalf("stream attribution lost: %d %+v %v", count, logs, err)
		}
	})

	t.Run("claude channel non-stream", func(t *testing.T) {
		newTestDB(t)
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != "supplier-key" {
				t.Errorf("claude request unexpected: %s %v", r.URL.Path, r.Header)
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"id":"msg_1","type":"message","role":"assistant","model":"claude-3","content":[{"type":"text","text":"Hi"}],"stop_reason":"end_turn","usage":{"input_tokens":9,"output_tokens":4}}`)
		}))
		defer upstream.Close()
		responsesTestChannel(t, upstream.URL, channel.ChannelTypeClaude)
		user := newUser(t, "gemini-cross-claude", common.RoleUser, 1000000)
		token := mustToken(t, user.ID, 1000000)
		rec := httptest.NewRecorder()
		geminiTestHandler().ServeHTTP(rec, geminiTestRequest(token.PlaintextKey(), "/v1beta/models/gpt-4o:generateContent",
			`{"contents":[{"role":"user","parts":[{"text":"hello"}]}],"generationConfig":{"maxOutputTokens":16}}`))
		var resp struct {
			Candidates []struct {
				Content struct {
					Parts []struct {
						Text string `json:"text"`
					} `json:"parts"`
				} `json:"content"`
				FinishReason string `json:"finishReason"`
			} `json:"candidates"`
			UsageMetadata *struct {
				Prompt     int64 `json:"promptTokenCount"`
				Candidates int64 `json:"candidatesTokenCount"`
			} `json:"usageMetadata"`
		}
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &resp) != nil ||
			len(resp.Candidates) != 1 || len(resp.Candidates[0].Content.Parts) != 1 || resp.Candidates[0].Content.Parts[0].Text != "Hi" ||
			resp.Candidates[0].FinishReason != "STOP" || resp.UsageMetadata == nil || resp.UsageMetadata.Prompt != 9 || resp.UsageMetadata.Candidates != 4 {
			t.Fatalf("gemini envelope lost: %d %s", rec.Code, rec.Body)
		}
		logs, count, err := model.ListLogs(user.ID, 1, 10, "")
		if err != nil || count != 1 || logs[0].PromptTokens != 9 || logs[0].CompletionTokens != 4 || logs[0].Status != 1 || logs[0].Protocol != "Gemini" {
			t.Fatalf("cross-protocol attribution lost: %d %+v %v", count, logs, err)
		}
	})
}
