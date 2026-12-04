package gemini

import (
	"errors"
	"io"
	"net/http"
	"starhub/relay/dto"
	"strings"
	"testing"
)

func TestStreamCallIdentityAcrossFrames(t *testing.T) {
	body := "data: " + `{"candidates":[{"content":{"parts":[{"functionCall":{"name":"foo","args":{}}}]}}]}` + "\n\ndata: " + `{"candidates":[{"content":{"parts":[{"functionCall":{"id":"native","name":"bar","args":{}}}]},"finishReason":"STOP"}]}` + "\n\n"
	r, _ := New().StreamChatEvents(&http.Response{Body: io.NopCloser(strings.NewReader(body))})
	defer r.Close()
	a, err := r.Next()
	if err != nil {
		t.Fatal(err)
	}
	b, err := r.Next()
	if err != nil {
		t.Fatal(err)
	}
	if a.ToolCalls[0].Index != 0 || b.ToolCalls[0].Index != 1 || a.ToolCalls[0].ID == "" || b.ToolCalls[0].ID != "native" {
		t.Fatalf("bad identity: %+v %+v", a, b)
	}
	out, err := dto.BuildGeminiChatRequest(&dto.ChatRequest{Messages: []dto.ChatMessage{
		{Role: "assistant", ToolCalls: []dto.ToolCall{{ID: "native", Name: "bar", Arguments: `{"n":9007199254740993}`}}},
		{Role: "tool", ToolName: "bar", ToolCallID: "native", Text: "ok"},
	}})
	if err != nil || strings.Count(string(out), `"id":"native"`) != 2 || !strings.Contains(string(out), "9007199254740993") {
		t.Fatalf("identity or precision lost: %s %v", out, err)
	}
}

func TestStreamRequiresTerminalFrame(t *testing.T) {
	for _, body := range []string{"data: {broken}\n\n", "data: {\"candidates\":[{\"content\":{\"parts\":[{\"functionCall\":{\"name\":\"foo\",\"args\":{}}}]}}]}\n\n"} {
		r, _ := New().StreamChatEvents(&http.Response{Body: io.NopCloser(strings.NewReader(body))})
		var err error
		for err == nil {
			_, err = r.Next()
		}
		_ = r.Close()
		if errors.Is(err, io.EOF) {
			t.Fatalf("truncated or malformed stream accepted: %s", body)
		}
	}
}
