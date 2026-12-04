package dto

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// ---------------------------------------------------------------------------
// Gemini -> IR (native /v1beta inbound parsed for cross-protocol channels)
// ---------------------------------------------------------------------------

// ParseGeminiChatRequest parses a native Gemini generateContent body into
// IR. It runs only after ParseGeminiRequest admitted the body, so it stays
// compatible with native-only extensions by declining conversions that lose signed parts.
func ParseGeminiChatRequest(body []byte) (*ChatRequest, error) {
	if trimmed := bytes.TrimSpace(body); len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, errors.New("Gemini request must be a JSON object")
	}
	canonical, err := canonicalGeminiFields(body, map[string]string{
		"system_instruction": "systemInstruction",
		"generation_config":  "generationConfig",
		"tool_config":        "toolConfig",
		"safety_settings":    "safetySettings",
		"cached_content":     "cachedContent",
	})
	if err != nil {
		return nil, err
	}
	// Protobuf JSON accepts snake_case inside generationConfig too.
	var topLevel map[string]json.RawMessage
	if err := json.Unmarshal(canonical, &topLevel); err != nil {
		return nil, err
	}
	if raw := topLevel["cachedContent"]; len(raw) > 0 && string(raw) != `""` && string(raw) != "null" {
		return nil, fmt.Errorf("%w: provider-owned cached content", ErrUnsupportedConversion)
	}
	// safetySettings have no IR representation and are silently lost by a
	// conversion: fail closed so such requests stay on gemini-native
	// channels (the passthrough forwards them byte-faithfully).
	if raw := topLevel["safetySettings"]; len(raw) > 0 && string(raw) != "null" && string(raw) != "[]" {
		return nil, fmt.Errorf("%w: gemini safetySettings", ErrUnsupportedConversion)
	}
	if raw := topLevel["generationConfig"]; len(raw) > 0 && string(raw) != "null" {
		if normalized, err := canonicalGeminiFields(raw, map[string]string{
			"max_output_tokens":    "maxOutputTokens",
			"stop_sequences":       "stopSequences",
			"thinking_config":      "thinkingConfig",
			"top_p":                "topP",
			"top_k":                "topK",
			"response_mime_type":   "responseMimeType",
			"response_schema":      "responseSchema",
			"response_json_schema": "responseJsonSchema",
			"candidate_count":      "candidateCount",
		}); err == nil {
			topLevel["generationConfig"] = normalized
			if remarshaled, err := json.Marshal(topLevel); err == nil {
				canonical = remarshaled
			}
		} else {
			return nil, err
		}
	}
	var req struct {
		Contents          []geminiRequestContent `json:"contents"`
		SystemInstruction *geminiRequestContent  `json:"systemInstruction"`
		Tools             []json.RawMessage      `json:"tools"`
		ToolConfig        json.RawMessage        `json:"toolConfig"`
		GenerationConfig  struct {
			MaxOutputTokens    *int64          `json:"maxOutputTokens"`
			Temperature        *float64        `json:"temperature"`
			TopP               *float64        `json:"topP"`
			TopK               *int64          `json:"topK"`
			Seed               *int64          `json:"seed"`
			StopSequences      []string        `json:"stopSequences"`
			ThinkingConfig     json.RawMessage `json:"thinkingConfig"`
			ResponseMimeType   string          `json:"responseMimeType"`
			ResponseSchema     json.RawMessage `json:"responseSchema"`
			ResponseJSONSchema json.RawMessage `json:"responseJsonSchema"`
			CandidateCount     *int64          `json:"candidateCount"`
		} `json:"generationConfig"`
	}
	if err := json.Unmarshal(canonical, &req); err != nil {
		return nil, err
	}
	if req.GenerationConfig.CandidateCount != nil && *req.GenerationConfig.CandidateCount != 1 {
		return nil, fmt.Errorf("%w: multiple candidates", ErrUnsupportedConversion)
	}
	if len(req.GenerationConfig.ResponseJSONSchema) > 0 && string(req.GenerationConfig.ResponseJSONSchema) != "null" {
		if len(req.GenerationConfig.ResponseSchema) > 0 && string(req.GenerationConfig.ResponseSchema) != "null" {
			return nil, ErrUnsupportedConversion
		}
		req.GenerationConfig.ResponseSchema = req.GenerationConfig.ResponseJSONSchema
	}
	var toolConfig *struct {
		FunctionCallingConfig *struct {
			Mode                 string   `json:"mode"`
			AllowedFunctionNames []string `json:"allowedFunctionNames"`
		} `json:"functionCallingConfig"`
	}
	if len(req.ToolConfig) > 0 && string(req.ToolConfig) != "null" {
		normalized, err := canonicalGeminiFields(req.ToolConfig, map[string]string{
			"function_calling_config": "functionCallingConfig",
		})
		if err != nil {
			return nil, err
		}
		// The mode and function names nest one level deeper.
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(normalized, &fields); err == nil {
			if raw := fields["functionCallingConfig"]; len(raw) > 0 {
				if inner, err := canonicalGeminiFields(raw, map[string]string{
					"allowed_function_names": "allowedFunctionNames",
				}); err == nil {
					fields["functionCallingConfig"] = inner
					if remarshaled, err := json.Marshal(fields); err == nil {
						normalized = remarshaled
					}
				}
			}
		}
		if err := json.Unmarshal(normalized, &toolConfig); err != nil {
			return nil, err
		}
	}
	ir := &ChatRequest{
		MaxTokens:   0,
		Temperature: req.GenerationConfig.Temperature,
		TopP:        req.GenerationConfig.TopP,
		TopK:        req.GenerationConfig.TopK,
		Seed:        req.GenerationConfig.Seed,
		Stop:        req.GenerationConfig.StopSequences,
	}
	if req.GenerationConfig.MaxOutputTokens != nil {
		ir.MaxTokens = *req.GenerationConfig.MaxOutputTokens
	}
	responseFormat, err := GeminiResponseFormatToIR(req.GenerationConfig.ResponseMimeType, req.GenerationConfig.ResponseSchema)
	if err != nil {
		return nil, err
	}
	ir.ResponseFormat = responseFormat
	ir.ReasoningEffort = ReasoningEffortFromGeminiThinking(req.GenerationConfig.ThinkingConfig)
	if toolConfig != nil && toolConfig.FunctionCallingConfig != nil {
		config := toolConfig.FunctionCallingConfig
		switch config.Mode {
		case "NONE":
			// The OpenAI wire format spells the plain modes as strings.
			ir.ToolChoice = json.RawMessage(`"none"`)
		case "ANY":
			if len(config.AllowedFunctionNames) == 1 {
				ir.ToolChoice = mustJSON(map[string]any{
					"type": "function", "function": map[string]any{"name": config.AllowedFunctionNames[0]},
				})
			} else {
				ir.ToolChoice = json.RawMessage(`"required"`)
			}
		case "", "AUTO":
			if len(config.AllowedFunctionNames) > 0 {
				return nil, ErrUnsupportedConversion
			}
		case "VALIDATED":
			return nil, ErrUnsupportedConversion
		default:
			return nil, ErrUnsupportedConversion
		}
	}
	for _, raw := range req.Tools {
		tools, err := parseGeminiToolDeclarations(raw)
		if err != nil {
			return nil, err
		}
		ir.Tools = append(ir.Tools, tools...)
	}
	if toolConfig != nil && toolConfig.FunctionCallingConfig != nil && toolConfig.FunctionCallingConfig.Mode == "ANY" && len(toolConfig.FunctionCallingConfig.AllowedFunctionNames) > 0 {
		allowed := map[string]bool{}
		for _, name := range toolConfig.FunctionCallingConfig.AllowedFunctionNames {
			allowed[name] = true
		}
		var filtered []Tool
		for _, tool := range ir.Tools {
			if allowed[tool.Name] {
				filtered = append(filtered, tool)
				delete(allowed, tool.Name)
			}
		}
		if len(allowed) > 0 || len(filtered) == 0 {
			return nil, ErrUnsupportedConversion
		}
		ir.Tools = filtered
	}
	if req.SystemInstruction != nil {
		if text := geminiContentText(req.SystemInstruction.Parts); text != "" {
			ir.Messages = append(ir.Messages, ChatMessage{Role: "system", Text: text})
		}
	}
	// callIDs pairs replayed function calls with their responses. Gemini
	// natively identifies calls by name (and optionally by an explicit id);
	// OpenAI requires call-scoped ids, so explicit ids are preserved and
	// missing ones are synthesized uniquely (never colliding with each
	// other, a pattern the "call_name_N" shape could otherwise produce).
	issued := map[string]int{}
	seen := map[string]bool{}
	pending := map[string][]string{}
	nextGeminiCallID := func(name, explicit string) string {
		if explicit != "" {
			seen[explicit] = true
			pending[name] = append(pending[name], explicit)
			return explicit
		}
		for n := issued[name] + 1; ; n++ {
			id := "call_" + name + "_" + strconv.Itoa(n)
			if !seen[id] {
				issued[name] = n
				seen[id] = true
				pending[name] = append(pending[name], id)
				return id
			}
		}
	}
	pairGeminiCallID := func(name, explicit string) string {
		if explicit != "" {
			seen[explicit] = true
			// Drop the pairing entry so a second response cannot reuse it.
			if queue := pending[name]; len(queue) > 0 {
				for i, id := range queue {
					if id == explicit {
						pending[name] = append(queue[:i:i], queue[i+1:]...)
						break
					}
				}
			}
			return explicit
		}
		if queue := pending[name]; len(queue) > 0 {
			id := queue[0]
			pending[name] = queue[1:]
			return id
		}
		// A response whose call was not replayed: still needs a unique id.
		return nextGeminiCallID(name, "")
	}
	for _, content := range req.Contents {
		role := "user"
		if content.Role == "model" {
			role = "assistant"
		}
		var text strings.Builder
		var images []ImageInput
		var calls []ToolCall
		var responses []ChatMessage
		for _, raw := range content.Parts {
			part, err := canonicalGeminiFields(raw, map[string]string{
				"inline_data": "inlineData", "file_data": "fileData",
				"function_call": "functionCall", "function_response": "functionResponse", "thought_signature": "thoughtSignature",
			})
			if err != nil {
				continue
			}
			var fields map[string]json.RawMessage
			if json.Unmarshal(part, &fields) != nil {
				continue
			}
			var signature string
			if raw := fields["thoughtSignature"]; raw != nil {
				if fields["functionCall"] == nil || json.Unmarshal(raw, &signature) != nil {
					return nil, ErrUnsupportedConversion
				}
			}
			switch {
			case len(fields["text"]) > 0:
				var textPart string
				if json.Unmarshal(fields["text"], &textPart) == nil && textPart != "" {
					text.WriteString(textPart)
					text.WriteByte(' ')
				}
			case len(fields["inlineData"]) > 0:
				var media struct {
					MimeType      string `json:"mimeType"`
					SnakeMimeType string `json:"mime_type"`
					Data          string `json:"data"`
				}
				if json.Unmarshal(fields["inlineData"], &media) == nil && media.Data != "" {
					if media.MimeType == "" {
						media.MimeType = media.SnakeMimeType
					}
					images = append(images, ImageInput{Base64: media.Data, MediaType: media.MimeType})
				}
			case len(fields["fileData"]) > 0:
				var media struct {
					MimeType      string `json:"mimeType"`
					SnakeMimeType string `json:"mime_type"`
					FileURI       string `json:"fileUri"`
					SnakeFileURI  string `json:"file_uri"`
				}
				if json.Unmarshal(fields["fileData"], &media) == nil {
					if media.MimeType == "" {
						media.MimeType = media.SnakeMimeType
					}
					if media.FileURI == "" {
						media.FileURI = media.SnakeFileURI
					}
					if strings.HasPrefix(media.FileURI, "http://") || strings.HasPrefix(media.FileURI, "https://") {
						images = append(images, ImageInput{URL: media.FileURI, MediaType: media.MimeType})
					}
				}
			case len(fields["functionCall"]) > 0:
				var call struct {
					ID   string          `json:"id"`
					Name string          `json:"name"`
					Args json.RawMessage `json:"args"`
				}
				if json.Unmarshal(fields["functionCall"], &call) == nil && call.Name != "" {
					calls = append(calls, ToolCall{
						ThoughtSignature: signature, ID: nextGeminiCallID(call.Name, call.ID),
						Name:      call.Name,
						Arguments: geminiArguments(call.Args),
					})
				}
			case len(fields["functionResponse"]) > 0:
				var resp struct {
					ID       string          `json:"id"`
					Name     string          `json:"name"`
					Response json.RawMessage `json:"response"`
				}
				if json.Unmarshal(fields["functionResponse"], &resp) == nil && resp.Name != "" {
					payload := string(resp.Response)
					if payload == "" || payload == "null" {
						payload = "{}"
					}
					responses = append(responses, ChatMessage{
						Role: "tool", ToolName: resp.Name,
						ToolCallID: pairGeminiCallID(resp.Name, resp.ID),
						Text:       payload,
					})
				}
			}
		}
		body := strings.TrimSpace(text.String())
		if len(responses) > 0 {
			if body != "" {
				ir.Messages = append(ir.Messages, ChatMessage{Role: role, Text: body})
			}
			ir.Messages = append(ir.Messages, responses...)
			continue
		}
		if len(calls) > 0 {
			// An assistant turn with function calls: text and calls share
			// one IR message (the OpenAI shape).
			ir.Messages = append(ir.Messages, ChatMessage{
				Role: "assistant", Text: body, Images: images, ToolCalls: calls,
			})
			continue
		}
		msg := ChatMessage{Role: role, Text: body, Images: images}
		if body == "" && len(images) == 0 {
			continue
		}
		ir.Messages = append(ir.Messages, msg)
	}
	return ir, nil
}

// parseGeminiToolDeclarations reads one tools[] entry. Server-side tools
// (googleSearch and friends) have no IR representation and are skipped.
func parseGeminiToolDeclarations(raw json.RawMessage) ([]Tool, error) {
	var entry map[string]json.RawMessage
	if json.Unmarshal(raw, &entry) != nil {
		return nil, ErrUnsupportedConversion
	}
	declarations := entry["functionDeclarations"]
	if declarations == nil {
		declarations = entry["function_declarations"]
	}
	if len(declarations) == 0 {
		return nil, ErrUnsupportedConversion
	}
	var decs []struct {
		Name                      string          `json:"name"`
		Description               string          `json:"description"`
		Parameters                json.RawMessage `json:"parameters"`
		ParametersJSONSchema      json.RawMessage `json:"parametersJsonSchema"`
		SnakeParametersJSONSchema json.RawMessage `json:"parameters_json_schema"`
	}
	if json.Unmarshal(declarations, &decs) != nil {
		return nil, ErrUnsupportedConversion
	}
	tools := make([]Tool, 0, len(decs))
	for _, dec := range decs {
		if dec.Name != "" {
			params := dec.Parameters
			jsonParams := dec.ParametersJSONSchema
			if len(dec.SnakeParametersJSONSchema) > 0 {
				if len(jsonParams) > 0 {
					return nil, ErrUnsupportedConversion
				}
				jsonParams = dec.SnakeParametersJSONSchema
			}
			if len(jsonParams) > 0 && string(jsonParams) != "null" {
				if len(params) > 0 && string(params) != "null" {
					return nil, ErrUnsupportedConversion
				}
				params = jsonParams
			} else if len(params) > 0 && string(params) != "null" {
				converted, err := SchemaToJSONSchema(params)
				if err != nil {
					return nil, ErrUnsupportedConversion
				}
				params = converted
			}
			tools = append(tools, Tool{Name: dec.Name, Description: dec.Description, Parameters: params})
		}
	}
	return tools, nil
}

func geminiContentText(parts []json.RawMessage) string {
	var sb strings.Builder
	for _, raw := range parts {
		var part struct {
			Text string `json:"text"`
		}
		if json.Unmarshal(raw, &part) == nil && part.Text != "" {
			sb.WriteString(part.Text)
			sb.WriteByte(' ')
		}
	}
	return strings.TrimSpace(sb.String())
}

func geminiArguments(args json.RawMessage) string {
	if len(args) == 0 || string(args) == "null" {
		return "{}"
	}
	return string(args)
}

// ---------------------------------------------------------------------------
// IR -> Gemini (gemini-in clients served by non-gemini channels)
// ---------------------------------------------------------------------------

// BuildGeminiChatResponse serializes a non-stream IR chat response into a
// native Gemini generateContent envelope (the mirror of
// ParseGeminiChatResponse on the client side).
func BuildGeminiChatResponse(resp *ChatResponse) ([]byte, error) {
	parts := make([]map[string]any, 0, 1+len(resp.ToolCalls))
	if resp.Text != "" {
		parts = append(parts, map[string]any{"text": resp.Text})
	}
	for _, tc := range resp.ToolCalls {
		args, err := GeminiToolArguments(tc.Name, tc.Arguments)
		if err != nil {
			return nil, err
		}
		call := map[string]any{"name": tc.Name, "args": args}
		if tc.ID != "" {
			call["id"] = tc.ID
		}
		part := map[string]any{"functionCall": call}
		if tc.ThoughtSignature != "" {
			part["thoughtSignature"] = tc.ThoughtSignature
		}
		parts = append(parts, part)
	}
	if len(parts) == 0 {
		parts = append(parts, map[string]any{"text": ""})
	}
	finish := GeminiFinishReason(resp.FinishReason)
	body := map[string]any{
		"candidates": []map[string]any{{
			"content":      map[string]any{"role": "model", "parts": parts},
			"finishReason": finish,
			"index":        0,
		}},
	}
	if resp.Model != "" {
		body["modelVersion"] = resp.Model
	}
	if usage := GeminiUsageMetadata(resp.Usage); usage != nil {
		body["usageMetadata"] = usage
	}
	return json.Marshal(body)
}

// GeminiFinishReason maps an IR finish reason onto the native enum. Other
// protocols' reasons never leak through raw: unknown values map to OTHER,
// a defined enum value.
func GeminiFinishReason(finish string) string {
	switch finish {
	case "", "stop", "tool_calls":
		return "STOP"
	case "length":
		return "MAX_TOKENS"
	case "content_filter":
		return "SAFETY"
	}
	if finish == "" {
		return "STOP"
	}
	return "OTHER"
}

// GeminiUsageMetadata renders IR usage as native usageMetadata (the mirror
// of ParseGeminiUsage). The IR completion total includes reasoning tokens;
// Gemini reports them as a separate category, so the candidate count is the
// visible output only (never counted twice).
func GeminiUsageMetadata(usage *Usage) map[string]any {
	if usage == nil {
		return nil
	}
	candidates := usage.CompletionTokens
	var reasoning int64
	if usage.CompletionTokensDetails != nil {
		reasoning = usage.CompletionTokensDetails.ReasoningTokens
		reasoning = max(0, min(reasoning, candidates))
		candidates -= reasoning
	}
	metadata := map[string]any{
		"promptTokenCount":     usage.PromptTokens,
		"candidatesTokenCount": candidates,
		"totalTokenCount":      usage.TotalTokens(),
	}
	if reasoning > 0 {
		metadata["thoughtsTokenCount"] = reasoning
	}
	if usage.CachedTokens() > 0 {
		metadata["cachedContentTokenCount"] = usage.CachedTokens()
	}
	return metadata
}

// BuildGeminiStreamChunk serializes one IR stream delta as a native
// streamGenerateContent SSE payload. The terminal chunk carries the finish
// reason and the usage snapshot; Gemini has no [DONE] sentinel.
func BuildGeminiStreamChunk(delta string, finish string, usage *Usage) ([]byte, error) {
	candidate := map[string]any{"index": 0}
	if delta != "" {
		candidate["content"] = map[string]any{"role": "model", "parts": []map[string]any{{"text": delta}}}
	}
	if finish != "" {
		candidate["finishReason"] = GeminiFinishReason(finish)
	}
	body := map[string]any{"candidates": []map[string]any{candidate}}
	if usage != nil {
		body["usageMetadata"] = GeminiUsageMetadata(usage)
	}
	return json.Marshal(body)
}

// BuildGeminiToolCallStreamChunk serializes one complete streamed tool call
// as a native streamGenerateContent SSE payload (Gemini delivers a
// functionCall part in one piece; the gateway accumulates the fragments).
func BuildGeminiToolCallStreamChunk(name, args string, finish string, usage *Usage) ([]byte, error) {
	arguments, err := GeminiToolArguments(name, args)
	if err != nil {
		return nil, err
	}
	part := map[string]any{"functionCall": map[string]any{"name": name, "args": arguments}}
	candidate := map[string]any{"content": map[string]any{"role": "model", "parts": []map[string]any{part}}, "index": 0}
	if finish != "" {
		candidate["finishReason"] = GeminiFinishReason(finish)
	}
	body := map[string]any{"candidates": []map[string]any{candidate}}
	if usage != nil {
		body["usageMetadata"] = GeminiUsageMetadata(usage)
	}
	return json.Marshal(body)
}

// GeminiToolArguments validates a complete call without rewriting numeric data.
func GeminiToolArguments(name, args string) (json.RawMessage, error) {
	if strings.TrimSpace(name) == "" {
		return nil, errors.New("tool call has no function name")
	}
	if strings.TrimSpace(args) == "" {
		args = "{}"
	}
	trimmed := bytes.TrimSpace([]byte(args))
	if !json.Valid(trimmed) || len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, errors.New("tool call arguments must be a complete JSON object")
	}
	return json.RawMessage(trimmed), nil
}
