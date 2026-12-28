package dto

import (
	"encoding/json"
	"fmt"
	"strings"
)

// ---------------------------------------------------------------------------
// IR -> Gemini (gemini channels)
// ---------------------------------------------------------------------------

type geminiPart struct {
	ThoughtSignature string            `json:"thoughtSignature,omitempty"`
	Text             string            `json:"text,omitempty"`
	InlineData       *geminiInlineData `json:"inline_data,omitempty"`
	FileData         *geminiFileData   `json:"file_data,omitempty"`
	FunctionCall     *struct {
		ID   string          `json:"id,omitempty"`
		Name string          `json:"name"`
		Args json.RawMessage `json:"args"`
	} `json:"functionCall,omitempty"`
	FunctionResponse *struct {
		ID       string          `json:"id,omitempty"`
		Name     string          `json:"name"`
		Response json.RawMessage `json:"response"`
	} `json:"functionResponse,omitempty"`
}

type geminiInlineData struct {
	MimeType string `json:"mime_type"`
	Data     string `json:"data"`
}

type geminiFileData struct {
	MimeType string `json:"mime_type,omitempty"`
	FileURI  string `json:"file_uri"`
}

type geminiContent struct {
	Role  string       `json:"role"`
	Parts []geminiPart `json:"parts"`
}

// CanReplayGeminiTools checks the signature-carrying turns since the last user prompt.
func CanReplayGeminiTools(ir *ChatRequest, inbound InboundFormat) bool {
	if geminiThinkingCapabilitiesFor(ir.Model).kind != geminiThinkingLevel {
		return true
	}
	if inbound == InboundClaude && len(ir.Tools) > 0 {
		return false
	}
	for i := len(ir.Messages) - 1; i >= 0; i-- {
		m := ir.Messages[i]
		if m.Role == "user" {
			break
		}
		if len(m.ToolCalls) > 0 && (inbound == InboundClaude || m.ToolCalls[0].ThoughtSignature == "") {
			return false
		}
	}
	return true
}

// BuildGeminiChatRequest serializes IR into a Gemini generateContent body.
func BuildGeminiChatRequest(ir *ChatRequest) ([]byte, error) {
	var out struct {
		SystemInstruction *geminiContent   `json:"systemInstruction,omitempty"`
		Contents          []geminiContent  `json:"contents"`
		GenerationConfig  map[string]any   `json:"generationConfig,omitempty"`
		Tools             []map[string]any `json:"tools,omitempty"`
		ToolConfig        map[string]any   `json:"toolConfig,omitempty"`
	}
	for _, m := range ir.Messages {
		switch m.Role {
		case "system":
			if out.SystemInstruction == nil {
				out.SystemInstruction = &geminiContent{
					Parts: []geminiPart{{Text: m.Text}},
				}
			}
		case "user", "assistant":
			content := geminiContent{Parts: []geminiPart{}}
			content.Role = geminiRole(m.Role)
			if m.Text != "" {
				content.Parts = append(content.Parts, geminiPart{Text: m.Text})
			}
			for _, img := range m.Images {
				if img.URL != "" {
					// Referenced media: Gemini fetches the file_uri itself.
					content.Parts = append(content.Parts, geminiPart{
						FileData: &geminiFileData{MimeType: img.MediaType, FileURI: img.URL},
					})
					continue
				}
				if img.Base64 != "" {
					mime := img.MediaType
					if mime == "" {
						mime = "image/png"
					}
					content.Parts = append(content.Parts, geminiPart{
						InlineData: &geminiInlineData{MimeType: mime, Data: img.Base64},
					})
				}
			}
			for _, tc := range m.ToolCalls {
				call := &struct {
					ID   string          `json:"id,omitempty"`
					Name string          `json:"name"`
					Args json.RawMessage `json:"args"`
				}{ID: tc.ID, Name: tc.Name}
				args, err := GeminiToolArguments(tc.Name, tc.Arguments)
				if err != nil {
					return nil, err
				}
				call.Args = args
				content.Parts = append(content.Parts, geminiPart{ThoughtSignature: tc.ThoughtSignature, FunctionCall: call})
			}
			if len(content.Parts) == 0 {
				content.Parts = append(content.Parts, geminiPart{Text: " "})
			}
			out.Contents = append(out.Contents, content)
		case "tool":
			// Preserve both name and ID so parallel calls remain distinguishable.
			name := m.ToolName
			if name == "" {
				name = m.ToolCallID
			}
			if name == "" {
				name = m.Text
			}
			resp := &struct {
				ID       string          `json:"id,omitempty"`
				Name     string          `json:"name"`
				Response json.RawMessage `json:"response"`
			}{ID: m.ToolCallID, Name: name}
			resp.Response = mustJSON(map[string]any{"result": m.Text})
			part := geminiPart{FunctionResponse: resp}
			if n := len(out.Contents); n > 0 && len(out.Contents[n-1].Parts) > 0 && out.Contents[n-1].Parts[0].FunctionResponse != nil {
				out.Contents[n-1].Parts = append(out.Contents[n-1].Parts, part)
			} else {
				out.Contents = append(out.Contents, geminiContent{Role: "user", Parts: []geminiPart{part}})
			}
		}
	}
	// Parallel tools may finish in a different order from their calls.
	for i := 1; i < len(out.Contents); i++ {
		parts := out.Contents[i].Parts
		if len(parts) < 2 || parts[0].FunctionResponse == nil {
			continue
		}
		if err := orderGeminiToolResults(out.Contents[i-1].Parts, parts); err != nil {
			return nil, err
		}
	}
	if len(ir.Tools) > 0 {
		decs := make([]map[string]any, 0, len(ir.Tools))
		for _, t := range ir.Tools {
			dec := map[string]any{"name": t.Name}
			if t.Description != "" {
				dec["description"] = t.Description
			}
			if len(t.Parameters) > 0 {
				converted, err := SchemaFromJSONSchema(t.Parameters)
				if err != nil {
					return nil, ErrUnsupportedConversion
				}
				dec["parameters"] = json.RawMessage(converted)
			}
			decs = append(decs, dec)
		}
		out.Tools = append(out.Tools, map[string]any{"function_declarations": decs})
	}
	choiceRaw, err := PortableToolChoice(ir.ToolChoice)
	if err != nil {
		return nil, err
	}
	if raw := choiceRaw; len(raw) > 0 {
		var mode string
		var selected string
		if json.Unmarshal(raw, &mode) == nil {
			switch mode {
			case "none":
				mode = "NONE"
			case "auto":
				mode = "AUTO"
			case "required":
				mode = "ANY"
			default:
				return nil, ErrUnsupportedConversion
			}
		} else {
			var choice struct {
				Type     string `json:"type"`
				Function struct {
					Name string `json:"name"`
				} `json:"function"`
			}
			if json.Unmarshal(raw, &choice) != nil || choice.Type != "function" || choice.Function.Name == "" {
				return nil, ErrUnsupportedConversion
			}
			mode, selected = "ANY", choice.Function.Name
		}
		config := map[string]any{"mode": mode}
		if selected != "" {
			config["allowedFunctionNames"] = []string{selected}
		}
		out.ToolConfig = map[string]any{"functionCallingConfig": config}
	}
	cfg := map[string]any{}
	if ir.MaxTokens > 0 {
		cfg["maxOutputTokens"] = ir.MaxTokens
	}
	if ir.Temperature != nil {
		cfg["temperature"] = *ir.Temperature
	}
	if ir.TopP != nil {
		cfg["topP"] = *ir.TopP
	}
	if ir.TopK != nil {
		cfg["topK"] = *ir.TopK
	}
	if ir.Seed != nil {
		cfg["seed"] = *ir.Seed
	}
	if len(ir.Stop) > 0 {
		cfg["stopSequences"] = ir.Stop
	}
	if thinking, ok := GeminiThinkingConfigForModel(ir.Model, ir.ReasoningEffort); ok {
		cfg["thinkingConfig"] = thinking
	}
	mimeType, schema, structured, err := IRResponseFormatToGemini(ir.ResponseFormat)
	if err != nil {
		return nil, fmt.Errorf("%w: response format", ErrUnsupportedConversion)
	}
	if structured {
		cfg["responseMimeType"] = mimeType
		if schema != nil {
			cfg["responseSchema"] = schema
		}
	}
	if len(cfg) > 0 {
		out.GenerationConfig = cfg
	}
	return json.Marshal(out)
}

func orderGeminiToolResults(previous, results []geminiPart) error {
	byID := make(map[string]geminiPart, len(results))
	for _, part := range results {
		result := part.FunctionResponse
		if result == nil || result.ID == "" || byID[result.ID].FunctionResponse != nil {
			return ErrUnsupportedConversion
		}
		byID[result.ID] = part
	}
	next := 0
	for _, part := range previous {
		call := part.FunctionCall
		if call == nil {
			continue
		}
		result, ok := byID[call.ID]
		if !ok || result.FunctionResponse.Name != call.Name {
			return ErrUnsupportedConversion
		}
		results[next] = result
		next++
		delete(byID, call.ID)
	}
	if len(byID) != 0 {
		return ErrUnsupportedConversion
	}
	return nil
}

func geminiRole(role string) string {
	if role == "assistant" {
		return "model"
	}
	return "user"
}

// ---------------------------------------------------------------------------
// Gemini response -> IR
// ---------------------------------------------------------------------------

// ParseGeminiChatResponse parses a generateContent response into IR.
func ParseGeminiChatResponse(body []byte) (*ChatResponse, error) {
	return parseGeminiChatResponse(body, true, &GeminiCompletion{})
}

func parseGeminiChatResponse(body []byte, synthesizeIDs bool, completion *GeminiCompletion) (*ChatResponse, error) {
	var resp GeminiResult
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("%w: invalid Gemini JSON", ErrInvalidChatResponse)
	}
	if err := completion.Observe(resp); err != nil {
		return nil, err
	}
	if synthesizeIDs && !completion.Complete() {
		return nil, fmt.Errorf("%w: incomplete Gemini response", ErrInvalidChatResponse)
	}
	usage, err := ParseGeminiUsage(body)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid Gemini usage", ErrInvalidChatResponse)
	}
	ir := &ChatResponse{Usage: usage, BillingOutput: GeminiResponseHasOutput(resp), BillingFiltered: completion.Blocked}
	if completion.Blocked {
		ir.FinishReason = "content_filter"
		return ir, nil
	}
	if len(resp.Candidates) == 0 {
		return ir, nil
	}
	c := resp.Candidates[0]
	switch c.FinishReason {
	case "STOP":
		ir.FinishReason = "stop"
	case "MAX_TOKENS":
		ir.FinishReason = "length"
	}
	var content geminiContent
	if len(c.Content) > 0 && json.Unmarshal(c.Content, &content) != nil {
		return nil, ErrInvalidChatResponse
	}
	var sb strings.Builder
	usedIDs := map[string]bool{}
	for _, part := range content.Parts {
		if part.FunctionCall != nil && part.FunctionCall.ID != "" {
			if usedIDs[part.FunctionCall.ID] {
				return nil, ErrInvalidChatResponse
			}
			usedIDs[part.FunctionCall.ID] = true
		}
	}
	for _, p := range content.Parts {
		if p.Text != "" {
			sb.WriteString(p.Text)
		}
		if p.FunctionCall != nil {
			id := p.FunctionCall.ID
			if id == "" && synthesizeIDs {
				for n := len(ir.ToolCalls); ; n++ {
					id = fmt.Sprintf("call_starhub_gemini_%d", n)
					if !usedIDs[id] {
						usedIDs[id] = true
						break
					}
				}
			}
			args := "{}"
			if len(p.FunctionCall.Args) > 0 {
				args = string(p.FunctionCall.Args)
			}
			if _, err := GeminiToolArguments(p.FunctionCall.Name, args); err != nil {
				return nil, ErrInvalidChatResponse
			}
			ir.ToolCalls = append(ir.ToolCalls, ToolCall{
				ThoughtSignature: p.ThoughtSignature, ID: id, Name: p.FunctionCall.Name, Arguments: args,
			})
		}
	}
	ir.Text = sb.String()
	if ir.FinishReason == "stop" && len(ir.ToolCalls) > 0 && synthesizeIDs {
		ir.FinishReason = "tool_calls"
	}
	return ir, nil
}

// ParseGeminiStreamPayload extracts the IR delta of one streamGenerateContent
// SSE chunk. Later chunks carry the final usageMetadata; a functionCall part
// arrives complete (one fragment per call).
func ParseGeminiStreamPayload(payload []byte) (*ChatStreamEvent, error) {
	return (&GeminiCompletion{}).ParseStreamPayload(payload)
}

func (c *GeminiCompletion) ParseStreamPayload(payload []byte) (*ChatStreamEvent, error) {
	resp, err := parseGeminiChatResponse(payload, false, c)
	if err != nil {
		return nil, err
	}
	ev := &ChatStreamEvent{
		BillingOutput:   resp.BillingOutput,
		BillingFiltered: resp.BillingFiltered,
		TextDelta:       resp.Text,
		FinishReason:    resp.FinishReason,
		Usage:           resp.Usage,
	}
	for i, call := range resp.ToolCalls {
		ev.ToolCalls = append(ev.ToolCalls, ToolCallDelta{
			ThoughtSignature: call.ThoughtSignature, Index: i,
			ID:       call.ID,
			Name:     call.Name,
			Fragment: call.Arguments,
		})
	}
	return ev, nil
}
