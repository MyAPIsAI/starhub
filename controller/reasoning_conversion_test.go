package controller

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
)

type reasoningStepReader struct {
	steps []string
	check func()
	index int
}

func (r *reasoningStepReader) Read(p []byte) (int, error) {
	if r.index == len(r.steps) {
		return 0, io.EOF
	}
	if r.index == 1 {
		r.check()
	}
	n := copy(p, r.steps[r.index])
	r.steps[r.index] = r.steps[r.index][n:]
	if r.steps[r.index] == "" {
		r.index++
	}
	return n, nil
}

func TestCrossProtocolReasoningStreamsBeforeAnswer(t *testing.T) {
	for _, format := range []dto.InboundFormat{dto.InboundClaude, dto.InboundGemini} {
		t.Run(string(format), func(t *testing.T) {
			newTestDB(t)
			responsesTestChannel(t, "https://reasoning-conversion.test", 1)
			u := newUser(t, "reasoning-conversion", common.RoleUser, 1000000)
			token := mustToken(t, u.ID, 1000000)
			rec := httptest.NewRecorder()
			marker := `"thinking_delta"`
			if format == dto.InboundGemini {
				marker = `"thought":true`
			}
			previous := upstreamHTTPClient
			t.Cleanup(func() { upstreamHTTPClient = previous })
			upstreamHTTPClient = &http.Client{Transport: geminiTestTransport(func(r *http.Request) (*http.Response, error) {
				body := &reasoningStepReader{steps: []string{
					"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"upstream reasoning\"}}]}\n\n",
					"data: {\"choices\":[{\"delta\":{\"content\":\"answer\"}}]}\n\n",
					"data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":300,\"completion_tokens_details\":{\"reasoning_tokens\":298}}}\n\ndata: [DONE]\n\n",
				}, check: func() {
					if !strings.Contains(rec.Body.String(), marker) || !rec.Flushed {
						t.Fatal("reasoning was not flushed before reading the answer")
					}
				}}
				return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(body)}, nil
			})}
			path, payload, handler := "/v1/messages", `{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}],"max_tokens":500,"stream":true}`, RelayClaudeChat
			if format == dto.InboundGemini {
				path, payload, handler = "/v1beta/models/gpt-4o:streamGenerateContent?alt=sse", `{"contents":[{"role":"user","parts":[{"text":"hello"}]}],"generationConfig":{"maxOutputTokens":500}}`, RelayGemini
			}
			req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(payload))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
			middleware.TokenAuth(middleware.Distribute(format)(http.HandlerFunc(handler))).ServeHTTP(rec, req)
			if rec.Code != 200 || !strings.Contains(rec.Body.String(), "answer") {
				t.Fatalf("stream failed: %d %s", rec.Code, rec.Body)
			}
			logs, count, err := model.ListLogs(u.ID, 1, 10, "")
			if err != nil || count != 1 || logs[0].CompletionTokens != 300 || logs[0].Status != 1 {
				t.Fatalf("reasoning usage changed: %+v %v", logs, err)
			}
		})
	}
}
