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
