package dto

import (
	"errors"
	"testing"
)

func TestOpenAIResponseValidity(t *testing.T) {
	for _, body := range []string{
		`{}`, `null`, `[]`, `{"choices":[]}`, `{"choices":[{}]}`,
		`{"choices":[{"message":{}}]}`,
		`{"error":{},"choices":[{"message":{"content":"text"}}]}`,
		`{"choices":[{"message":{"content":42}}]}`,
		`{"choices":[{"message":{"content":""}}]}`,
		`{"choices":[{"message":{"content":"text"}},{"message":{}}]}`,
		`{"choices":[{"message":{"tool_calls":[{"type":"function","function":{}}]}}]}`,
		`{"choices":[{"message":{"content":null},"finish_reason":"tool_calls"}]}`,
	} {
		if _, err := ParseOpenAIChatResponse([]byte(body)); !errors.Is(err, ErrInvalidChatResponse) {
			t.Errorf("invalid response accepted: %s, error=%v", body, err)
		}
	}
	for _, body := range []string{
		`{"choices":[{"message":{"content":"text"}}]}`,
		`{"choices":[{"message":{"content":""},"finish_reason":"stop"}]}`,
		`{"choices":[{"message":{"content":null},"finish_reason":"content_filter"}]}`,
		`{"choices":[{"message":{"content":[],"refusal":"cannot answer"},"finish_reason":"stop"}]}`,
		`{"choices":[{"message":{"content":[{"type":"refusal","refusal":"cannot answer"}]}}]}`,
		`{"choices":[{"message":{"tool_calls":[{"id":"call","type":"function","function":{"name":"lookup","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`,
		`{"choices":[{"message":{"content":"one"}},{"message":{"content":"two"}}]}`,
	} {
		if _, err := ParseOpenAIChatResponse([]byte(body)); err != nil {
			t.Errorf("valid response rejected: %s, error=%v", body, err)
		}
	}
}

func TestOpenAIChoiceFallbackRoundsAfterAllFragments(t *testing.T) {
	counts := OpenAIChoiceUsage{}
	for _, chunk := range []string{
		`{"choices":[{"index":1,"delta":{"tool_calls":[{"function":{"name":"f","arguments":"{"}}]}},{"index":0,"delta":{"content":"x"}}]}`,
		`{"choices":[{"index":1,"delta":{"tool_calls":[{"function":{"arguments":"}"}}]}}],"usage":{}}`,
	} {
		event, err := counts.ParseStreamEvent([]byte(chunk))
		if err != nil || event.Usage != nil {
			t.Fatalf("unexpected usage %v %v", event, err)
		}
	}
	estimated := counts.WithFallback(nil)
	if estimated.CompletionTokens != 2 || estimated.UsageSource != "estimated" {
		t.Fatal(estimated)
	}
	event, err := counts.ParseStreamEvent([]byte(`{"choices":[],"usage":{"prompt_tokens":0,"completion_tokens":0}}`))
	if err != nil || event.Usage == nil || counts.WithFallback(event.Usage) != event.Usage {
		t.Fatalf("explicit zero usage lost: %+v %v", event, err)
	}
}
