package dto

import (
	"testing"
)

func TestParseOpenAIStreamEventToolCalls(t *testing.T) {
	ev, err := ParseOpenAIStreamEvent([]byte(`{"choices":[{"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"lookup","arguments":"{\"q\":"}}]},"finish_reason":null}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(ev.ToolCalls) != 1 || ev.ToolCalls[0].Index != 0 || ev.ToolCalls[0].ID != "call_1" ||
		ev.ToolCalls[0].Name != "lookup" || ev.ToolCalls[0].Fragment != `{"q":` {
		t.Fatalf("first tool delta wrong: %+v", ev.ToolCalls)
	}
	ev, err = ParseOpenAIStreamEvent([]byte(`{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"cat\"}"}}]}}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(ev.ToolCalls) != 1 || ev.ToolCalls[0].ID != "" || ev.ToolCalls[0].Fragment != `"cat"}` {
		t.Fatalf("continuation delta wrong: %+v", ev.ToolCalls)
	}
}

func TestParseClaudeStreamEventToolUse(t *testing.T) {
	start, err := ParseClaudeStreamEvent([]byte(`{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"lookup","input":{}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if start.ToolID != "toolu_1" || start.ToolName != "lookup" || start.BlockIndex != 1 {
		t.Fatalf("tool_use start wrong: %+v", start)
	}
	delta, err := ParseClaudeStreamEvent([]byte(`{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"q\":"}}`))
	if err != nil {
		t.Fatal(err)
	}
	if delta.JSONFragment != `{"q":` || delta.BlockIndex != 1 || delta.TextDelta != "" {
		t.Fatalf("input_json_delta wrong: %+v", delta)
	}
}

func TestParseBedrockStreamEventToolUse(t *testing.T) {
	start, err := ParseBedrockStreamEvent([]byte(`{"type":"contentBlockStart","contentBlockIndex":2,"start":{"toolUse":{"toolUseId":"tu_1","name":"lookup"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(start.ToolCalls) != 1 || start.ToolCalls[0].Index != 2 || start.ToolCalls[0].ID != "tu_1" || start.ToolCalls[0].Name != "lookup" {
		t.Fatalf("bedrock tool start wrong: %+v", start.ToolCalls)
	}
	delta, err := ParseBedrockStreamEvent([]byte(`{"type":"contentBlockDelta","contentBlockIndex":2,"delta":{"toolUse":{"input":"{\"q\":"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(delta.ToolCalls) != 1 || delta.ToolCalls[0].Index != 2 || delta.ToolCalls[0].Fragment != `{"q":` {
		t.Fatalf("bedrock tool delta wrong: %+v", delta.ToolCalls)
	}
}

func TestParseGeminiStreamPayloadToolCall(t *testing.T) {
	ev, err := ParseGeminiStreamPayload([]byte(`{"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"lookup","args":{"q":"cat"}}}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":1}}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(ev.ToolCalls) != 1 || ev.ToolCalls[0].Index != 0 || ev.ToolCalls[0].Name != "lookup" ||
		ev.ToolCalls[0].Fragment != `{"q":"cat"}` || ev.Usage == nil || ev.Usage.PromptTokens != 5 {
		t.Fatalf("gemini tool stream wrong: %+v", ev)
	}
}
