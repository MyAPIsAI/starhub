package dto

import (
	"encoding/json"
	"strings"
	"testing"
)

// TestOpenAIToGeminiToolLoop verifies the function response of a converted
// tool loop carries the function NAME (Gemini identifies responses by name;
// the OpenAI call ID is meaningless upstream).
func TestOpenAIToGeminiToolLoop(t *testing.T) {
	src := `{
		"model": "gemini-2.5-flash",
		"messages": [
			{"role": "user", "content": "find a cat"},
			{"role": "assistant", "content": "", "tool_calls": [
				{"id": "call_9", "type": "function", "function": {"name": "lookup", "arguments": "{\"q\":\"cat\"}"}}
			]},
			{"role": "tool", "tool_call_id": "call_9", "content": "a furry animal"}
		],
		"tools": [{"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}]
	}`
	ir, err := ParseOpenAIChatRequest([]byte(src))
	if err != nil {
		t.Fatalf("parse openai: %v", err)
	}
	if ir.Messages[2].ToolName != "lookup" {
		t.Fatalf("tool name not resolved: %+v", ir.Messages[2])
	}
	body, err := BuildGeminiChatRequest(ir)
	if err != nil {
		t.Fatalf("build gemini: %v", err)
	}
	var req struct {
		Contents []struct {
			Role  string          `json:"role"`
			Parts []map[string]any `json:"parts"`
		} `json:"contents"`
		Tools []map[string]any `json:"tools"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("unmarshal gemini: %v (%s)", err, body)
	}
	if len(req.Contents) != 3 {
		t.Fatalf("contents wrong: %s", body)
	}
	last := req.Contents[2]
	if last.Role != "user" {
		t.Fatalf("function response must ride a user turn, got %s: %s", last.Role, body)
	}
	resp, _ := last.Parts[0]["functionResponse"].(map[string]any)
	if resp == nil || resp["name"] != "lookup" {
		t.Fatalf("functionResponse must be named lookup, got: %s", body)
	}
	if _, hasID := resp["id"]; hasID {
		t.Fatalf("functionResponse must not carry the openai call id: %s", body)
	}
	if len(req.Tools) != 1 || req.Tools[0]["function_declarations"] == nil {
		t.Fatalf("tools wrong: %s", body)
	}
}

// TestOpenAIToGeminiURLImage verifies referenced images become fileData
// parts instead of being dropped.
func TestOpenAIToGeminiURLImage(t *testing.T) {
	src := `{
		"model": "gemini-2.5-flash",
		"messages": [
			{"role": "user", "content": [
				{"type": "text", "text": "describe"},
				{"type": "image_url", "image_url": {"url": "https://example.test/cat.png"}}
			]}
		]
	}`
	ir, err := ParseOpenAIChatRequest([]byte(src))
	if err != nil {
		t.Fatalf("parse openai: %v", err)
	}
	body, err := BuildGeminiChatRequest(ir)
	if err != nil {
		t.Fatalf("build gemini: %v", err)
	}
	var req struct {
		Contents []struct {
			Parts []map[string]any `json:"parts"`
		} `json:"contents"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("unmarshal gemini: %v (%s)", err, body)
	}
	fileData, _ := req.Contents[0].Parts[1]["file_data"].(map[string]any)
	if fileData == nil || fileData["file_uri"] != "https://example.test/cat.png" {
		t.Fatalf("url image must become file_data: %s", body)
	}
}

func TestOpenAIToGeminiThinking(t *testing.T) {
	for _, tc := range []struct {
		model, effort string
		want          string
	}{
		{"gemini-2.5-flash", "low", `"thinkingBudget":1024`},
		{"gemini-2.5-flash", "medium", `"thinkingBudget":8192`},
		{"gemini-2.5-flash", "high", `"thinkingBudget":24576`},
		{"gemini-2.5-pro", "minimal", `"thinkingBudget":1024`},
		{"gemini-2.5-flash-lite", "low", `"thinkingBudget":1024`},
		{"gemini-3-pro", "high", `"thinkingLevel":"high"`},
		{"gemini-3-flash", "minimal", `"thinkingLevel":"low"`},
		{"gemini-3-pro-preview", "medium", `"thinkingLevel":"high"`},
		{"gemini-3.1-pro", "minimal", `"thinkingLevel":"low"`},
		{"gemini-2.5-flash-image", "high", ""},
		{"gemini-2.5-flash-native-audio", "high", ""},
		{"unknown-model", "high", ""},
		{"gemini-2.5-flash", "", ""},
		{"gemini-2.5-flash", "bogus", ""},
	} {
		ir := &ChatRequest{Model: tc.model, ReasoningEffort: tc.effort, Messages: []ChatMessage{{Role: "user", Text: "hi"}}}
		body, err := BuildGeminiChatRequest(ir)
		if err != nil {
			t.Fatalf("build gemini: %v", err)
		}
		if tc.want == "" {
			if strings.Contains(string(body), "thinkingConfig") {
				t.Fatalf("%s/%s must not set thinkingConfig: %s", tc.model, tc.effort, body)
			}
			continue
		}
		if !strings.Contains(string(body), tc.want) {
			t.Fatalf("%s/%s: expected %s in %s", tc.model, tc.effort, tc.want, body)
		}
	}
}

func TestOpenAIReasoningEffortParsed(t *testing.T) {
	ir, err := ParseOpenAIChatRequest([]byte(`{"model":"m","messages":[{"role":"user","content":"hi"}],"reasoning_effort":"HIGH"}`))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if ir.ReasoningEffort != "high" {
		t.Fatalf("reasoning effort not normalized: %q", ir.ReasoningEffort)
	}
}

func TestClaudeThinkingBudgetParsed(t *testing.T) {
	ir, err := ParseClaudeChatRequest([]byte(`{"model":"m","max_tokens":32,"messages":[{"role":"user","content":"hi"}],"thinking":{"type":"enabled","budget_tokens":8192}}`))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if ir.ReasoningEffort != "medium" {
		t.Fatalf("budget 8192 must map to medium, got %q", ir.ReasoningEffort)
	}
}

func TestClaudeToolNameResolved(t *testing.T) {
	ir, err := ParseClaudeChatRequest([]byte(`{"model":"m","max_tokens":32,"messages":[
		{"role":"assistant","content":[{"type":"tool_use","id":"tu_1","name":"lookup","input":{"q":"cat"}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu_1","content":"a furry animal"}]}
	]}`))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if ir.Messages[1].ToolName != "lookup" {
		t.Fatalf("claude tool name not resolved: %+v", ir.Messages[1])
	}
}

// TestGeminiChatRequestToIR covers the native inbound parse: messages,
// system instruction, tools, generation config and replayed tool history.
func TestGeminiChatRequestToIR(t *testing.T) {
	src := `{
		"systemInstruction": {"parts":[{"text":"be brief"}]},
		"contents": [
			{"role": "user", "parts": [
				{"text": "find a cat"},
				{"inlineData": {"mimeType": "image/png", "data": "AAEC"}},
				{"fileData": {"mimeType": "image/png", "fileUri": "https://example.test/cat.png"}}
			]},
			{"role": "model", "parts": [
				{"functionCall": {"name": "lookup", "args": {"q": "cat"}}}
			]},
			{"role": "user", "parts": [
				{"functionResponse": {"name": "lookup", "response": {"result": "a furry animal"}}}
			]}
		],
		"tools": [{"functionDeclarations": [{"name": "lookup", "description": "search", "parameters": {"type": "object"}}]}],
		"generationConfig": {"maxOutputTokens": 64, "temperature": 0.7, "stopSequences": ["END"], "thinkingConfig": {"thinkingBudget": 4096}}
	}`
	ir, err := ParseGeminiChatRequest([]byte(src))
	if err != nil {
		t.Fatalf("parse gemini: %v", err)
	}
	if len(ir.Messages) != 4 {
		t.Fatalf("message count wrong: %+v", ir.Messages)
	}
	if ir.Messages[0].Role != "system" || ir.Messages[0].Text != "be brief" {
		t.Fatalf("system wrong: %+v", ir.Messages[0])
	}
	user := ir.Messages[1]
	if user.Role != "user" || user.Text != "find a cat" || len(user.Images) != 2 {
		t.Fatalf("user message wrong: %+v", user)
	}
	if user.Images[0].Base64 != "AAEC" || user.Images[0].MediaType != "image/png" {
		t.Fatalf("inline image wrong: %+v", user.Images[0])
	}
	if user.Images[1].URL != "https://example.test/cat.png" {
		t.Fatalf("file data image wrong: %+v", user.Images[1])
	}
	assistant := ir.Messages[2]
	if assistant.Role != "assistant" || len(assistant.ToolCalls) != 1 || assistant.ToolCalls[0].Name != "lookup" {
		t.Fatalf("assistant call wrong: %+v", assistant)
	}
	if assistant.ToolCalls[0].Arguments != `{"q":"cat"}` {
		t.Fatalf("call arguments wrong: %s", assistant.ToolCalls[0].Arguments)
	}
	tool := ir.Messages[3]
	if tool.Role != "tool" || tool.ToolName != "lookup" || tool.ToolCallID != assistant.ToolCalls[0].ID {
		t.Fatalf("tool result not paired with its call: %+v vs %+v", tool, assistant)
	}
	if !strings.Contains(tool.Text, "a furry animal") {
		t.Fatalf("tool result text wrong: %q", tool.Text)
	}
	if ir.MaxTokens != 64 || ir.Temperature == nil || *ir.Temperature != 0.7 || len(ir.Stop) != 1 || ir.Stop[0] != "END" {
		t.Fatalf("generation config wrong: %+v", ir)
	}
	if ir.ReasoningEffort != "medium" {
		t.Fatalf("thinking budget 4096 must map to medium, got %q", ir.ReasoningEffort)
	}
	if len(ir.Tools) != 1 || ir.Tools[0].Name != "lookup" || ir.Tools[0].Description != "search" {
		t.Fatalf("tools wrong: %+v", ir.Tools)
	}
}

func TestGeminiChatRequestToIRSnakeCaseAndToolChoice(t *testing.T) {
	src := `{
		"contents": [{"role": "user", "parts": [{"text": "hi"}]}],
		"tools": [{"function_declarations": [{"name": "lookup"}]}],
		"tool_config": {"function_calling_config": {"mode": "ANY", "allowed_function_names": ["lookup"]}},
		"generation_config": {"max_output_tokens": 32, "top_p": 0.5, "thinking_config": {"thinking_level": "high"}}
	}`
	ir, err := ParseGeminiChatRequest([]byte(src))
	if err != nil {
		t.Fatalf("parse gemini: %v", err)
	}
	if len(ir.Tools) != 1 || ir.Tools[0].Name != "lookup" {
		t.Fatalf("snake_case tools wrong: %+v", ir.Tools)
	}
	var choice struct {
		Type     string `json:"type"`
		Function struct {
			Name string `json:"name"`
		} `json:"function"`
	}
	if err := json.Unmarshal(ir.ToolChoice, &choice); err != nil || choice.Type != "function" || choice.Function.Name != "lookup" {
		t.Fatalf("tool choice wrong: %s", ir.ToolChoice)
	}
	if ir.MaxTokens != 32 || ir.TopP == nil || *ir.TopP != 0.5 || ir.ReasoningEffort != "high" {
		t.Fatalf("snake_case generation config wrong: max=%d topP=%+v effort=%q", ir.MaxTokens, ir.TopP, ir.ReasoningEffort)
	}
}

// The plain tool-choice modes must serialize as OpenAI strings, not objects.
func TestGeminiToolChoicePlainModesAreStrings(t *testing.T) {
	for _, tc := range []struct {
		mode, want string
	}{
		{"NONE", `"none"`},
		{"ANY", `"required"`},
	} {
		src := `{"contents":[{"role":"user","parts":[{"text":"hi"}]}],"toolConfig":{"functionCallingConfig":{"mode":"` + tc.mode + `"}}}`
		ir, err := ParseGeminiChatRequest([]byte(src))
		if err != nil {
			t.Fatalf("parse gemini: %v", err)
		}
		if string(ir.ToolChoice) != tc.want {
			t.Fatalf("mode %s: tool choice = %s, want %s", tc.mode, ir.ToolChoice, tc.want)
		}
	}
}

// Native call ids are preserved and paired; synthesized ids never collide
// (two same-name calls pair FIFO with their responses in order).
func TestGeminiNativeCallIDPairing(t *testing.T) {
	src := `{
		"contents": [
			{"role": "user", "parts": [{"text": "go"}]},
			{"role": "model", "parts": [
				{"functionCall": {"id": "native-1", "name": "weather", "args": {"city": "Paris"}}},
				{"functionCall": {"name": "weather", "args": {"city": "London"}}}
			]},
			{"role": "user", "parts": [
				{"functionResponse": {"id": "native-1", "name": "weather", "response": {"temp": 21}}},
				{"functionResponse": {"name": "weather", "response": {"temp": 15}}}
			]}
		]
	}`
	ir, err := ParseGeminiChatRequest([]byte(src))
	if err != nil {
		t.Fatalf("parse gemini: %v", err)
	}
	calls := ir.Messages[1].ToolCalls
	if len(calls) != 2 {
		t.Fatalf("calls lost: %+v", ir.Messages)
	}
	if calls[0].ID != "native-1" || calls[1].ID == "native-1" || calls[1].ID == "" {
		t.Fatalf("call ids wrong: %+v", calls)
	}
	// The first response carries the native id; the second pairs FIFO with
	// the second (synthesized) call.
	if ir.Messages[2].ToolCallID != "native-1" {
		t.Fatalf("explicit response id lost: %+v", ir.Messages[2])
	}
	if ir.Messages[3].ToolCallID != calls[1].ID {
		t.Fatalf("FIFO pairing wrong: %+v vs %+v", ir.Messages[3], calls[1])
	}
	// Synthesized ids must be unique even across names whose shapes could
	// collide (a second call of "foo" vs a first call of "foo_2").
	ir2, err := ParseGeminiChatRequest([]byte(`{
		"contents": [
			{"role": "model", "parts": [
				{"functionCall": {"name": "foo_2", "args": {}}},
				{"functionCall": {"name": "foo", "args": {}}},
				{"functionCall": {"name": "foo", "args": {}}}
			]}
		]
	}`))
	if err != nil {
		t.Fatalf("parse gemini: %v", err)
	}
	ids := map[string]bool{}
	for _, call := range ir2.Messages[0].ToolCalls {
		if ids[call.ID] {
			t.Fatalf("call id collision: %s", call.ID)
		}
		ids[call.ID] = true
	}
}

// snake_case nested media fields keep their MIME type through the IR.
func TestGeminiInlineImageSnakeCaseMime(t *testing.T) {
	ir, err := ParseGeminiChatRequest([]byte(`{
		"contents": [{"role": "user", "parts": [
			{"inline_data": {"mime_type": "image/jpeg", "data": "QUJD"}},
			{"file_data": {"mime_type": "image/webp", "file_uri": "https://x.test/a.webp"}}
		]}]
	}`))
	if err != nil {
		t.Fatalf("parse gemini: %v", err)
	}
	images := ir.Messages[0].Images
	if len(images) != 2 || images[0].MediaType != "image/jpeg" || images[1].MediaType != "image/webp" {
		t.Fatalf("media mime types lost: %+v", images)
	}
}

func TestBuildGeminiChatResponse(t *testing.T) {
	ir := &ChatResponse{
		Model: "gpt-4o", Text: "Hi",
		ToolCalls: []ToolCall{{Name: "lookup", Arguments: `{"q":"cat"}`}},
		FinishReason: "tool_calls",
		Usage: &Usage{
			PromptTokens: 11, CompletionTokens: 7,
			PromptTokensDetails:     &PromptTokensDetails{CachedTokens: 3},
			CompletionTokensDetails: &CompletionTokensDetails{ReasoningTokens: 5},
		},
	}
	body, err := BuildGeminiChatResponse(ir)
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	var resp struct {
		ModelVersion string `json:"modelVersion"`
		Candidates   []struct {
			Content struct {
				Role  string          `json:"role"`
				Parts []map[string]any `json:"parts"`
			} `json:"content"`
			FinishReason string `json:"finishReason"`
		} `json:"candidates"`
		UsageMetadata map[string]any `json:"usageMetadata"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		t.Fatalf("unmarshal: %v (%s)", err, body)
	}
	if resp.ModelVersion != "gpt-4o" || len(resp.Candidates) != 1 || resp.Candidates[0].Content.Role != "model" {
		t.Fatalf("envelope wrong: %s", body)
	}
	if resp.Candidates[0].FinishReason != "STOP" {
		t.Fatalf("finish wrong: %s", body)
	}
	parts := resp.Candidates[0].Content.Parts
	if len(parts) != 2 || parts[0]["text"] != "Hi" {
		t.Fatalf("text part wrong: %s", body)
	}
	call, _ := parts[1]["functionCall"].(map[string]any)
	if call == nil || call["name"] != "lookup" {
		t.Fatalf("functionCall part wrong: %s", body)
	}
	// Reasoning tokens are a separate Gemini category: the candidate count
	// is the visible output only (7 total - 5 reasoning).
	if resp.UsageMetadata["promptTokenCount"].(float64) != 11 || resp.UsageMetadata["candidatesTokenCount"].(float64) != 2 ||
		resp.UsageMetadata["thoughtsTokenCount"].(float64) != 5 || resp.UsageMetadata["cachedContentTokenCount"].(float64) != 3 ||
		resp.UsageMetadata["totalTokenCount"].(float64) != 18 {
		t.Fatalf("usage metadata wrong: %s", body)
	}
}

func TestGeminiFinishReasonMapping(t *testing.T) {
	for _, tc := range []struct {
		finish, want string
	}{
		{"", "STOP"}, {"stop", "STOP"}, {"tool_calls", "STOP"},
		{"length", "MAX_TOKENS"}, {"content_filter", "SAFETY"},
		{"refusal", "OTHER"}, {"weird-enum", "OTHER"},
	} {
		if got := GeminiFinishReason(tc.finish); got != tc.want {
			t.Fatalf("GeminiFinishReason(%q) = %q, want %q", tc.finish, got, tc.want)
		}
	}
}

func TestBuildGeminiStreamChunk(t *testing.T) {
	delta, err := BuildGeminiStreamChunk("Hi", "", nil)
	if err != nil {
		t.Fatalf("delta chunk: %v", err)
	}
	if !strings.Contains(string(delta), `"text":"Hi"`) || strings.Contains(string(delta), "finishReason") {
		t.Fatalf("delta chunk wrong: %s", delta)
	}
	finish, err := BuildGeminiStreamChunk("", "length", &Usage{PromptTokens: 3, CompletionTokens: 1})
	if err != nil {
		t.Fatalf("finish chunk: %v", err)
	}
	if !strings.Contains(string(finish), `"finishReason":"MAX_TOKENS"`) || !strings.Contains(string(finish), `"promptTokenCount":3`) {
		t.Fatalf("finish chunk wrong: %s", finish)
	}
}

// TestGeminiInboundRoundTrip parses a native body, converts it for an
// OpenAI channel and checks the pieces survive.
func TestGeminiInboundRoundTrip(t *testing.T) {
	src := `{
		"systemInstruction": {"parts":[{"text":"be brief"}]},
		"contents": [
			{"role": "user", "parts": [{"text": "find a cat"}]},
			{"role": "model", "parts": [{"functionCall": {"name": "lookup", "args": {"q": "cat"}}}]},
			{"role": "user", "parts": [{"functionResponse": {"name": "lookup", "response": {"result": "a furry animal"}}}]}
		],
		"tools": [{"functionDeclarations": [{"name": "lookup"}]}]
	}`
	ir, err := ParseGeminiChatRequest([]byte(src))
	if err != nil {
		t.Fatalf("parse gemini: %v", err)
	}
	openAIBody, err := BuildOpenAIChatRequest(ir)
	if err != nil {
		t.Fatalf("build openai: %v", err)
	}
	var req struct {
		Messages []map[string]any `json:"messages"`
		Tools    []map[string]any `json:"tools"`
	}
	if err := json.Unmarshal(openAIBody, &req); err != nil {
		t.Fatalf("unmarshal openai: %v (%s)", err, openAIBody)
	}
	if len(req.Messages) != 4 || req.Messages[0]["role"] != "system" {
		t.Fatalf("messages wrong: %s", openAIBody)
	}
	assistant := req.Messages[2]
	calls, _ := assistant["tool_calls"].([]any)
	if len(calls) != 1 {
		t.Fatalf("assistant tool call lost: %s", openAIBody)
	}
	call, _ := calls[0].(map[string]any)
	if call["id"] != "call_lookup_1" {
		t.Fatalf("synthesized call id wrong: %s", openAIBody)
	}
	toolMsg := req.Messages[3]
	if toolMsg["role"] != "tool" || toolMsg["tool_call_id"] != call["id"] {
		t.Fatalf("tool message not paired: %s", openAIBody)
	}
}

// The Gemini thinkingConfig survives the conversion into both the OpenAI
// and the Claude outbound wire formats.
func TestGeminiThinkingRoundTrip(t *testing.T) {
	src := `{"contents":[{"role":"user","parts":[{"text":"hi"}]}],"generationConfig":{"thinkingConfig":{"thinkingLevel":"high"}}}`
	ir, err := ParseGeminiChatRequest([]byte(src))
	if err != nil {
		t.Fatalf("parse gemini: %v", err)
	}
	if ir.ReasoningEffort != "high" {
		t.Fatalf("effort lost: %q", ir.ReasoningEffort)
	}
	openAIBody, err := BuildOpenAIChatRequest(ir)
	if err != nil {
		t.Fatalf("build openai: %v", err)
	}
	var openAIReq struct {
		ReasoningEffort string `json:"reasoning_effort"`
	}
	if err := json.Unmarshal(openAIBody, &openAIReq); err != nil || openAIReq.ReasoningEffort != "high" {
		t.Fatalf("reasoning_effort lost: %s", openAIBody)
	}
	claudeBody, err := BuildClaudeChatRequest(ir)
	if err != nil {
		t.Fatalf("build claude: %v", err)
	}
	var claudeReq struct {
		MaxTokens int64 `json:"max_tokens"`
		Thinking  *struct {
			Type         string `json:"type"`
			BudgetTokens int64  `json:"budget_tokens"`
		} `json:"thinking"`
	}
	if err := json.Unmarshal(claudeBody, &claudeReq); err != nil {
		t.Fatalf("unmarshal claude: %v (%s)", err, claudeBody)
	}
	if claudeReq.Thinking == nil || claudeReq.Thinking.Type != "enabled" || claudeReq.Thinking.BudgetTokens != 2048 ||
		claudeReq.MaxTokens <= claudeReq.Thinking.BudgetTokens {
		// high maps to 24576, scaled to max_tokens/2 (2048 of the 4096
		// default) because Claude requires the budget below max_tokens.
		t.Fatalf("claude thinking lost: %s", claudeBody)
	}
}
