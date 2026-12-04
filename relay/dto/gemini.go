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
	Text         string            `json:"text,omitempty"`
	InlineData   *geminiInlineData `json:"inline_data,omitempty"`
	FileData     *geminiFileData   `json:"file_data,omitempty"`
	FunctionCall *struct {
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
				content.Parts = append(content.Parts, geminiPart{FunctionCall: call})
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
			out.Contents = append(out.Contents, geminiContent{
				Role:  "user",
				Parts: []geminiPart{{FunctionResponse: resp}},
			})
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
	return parseGeminiChatResponse(body, true)
}

func parseGeminiChatResponse(body []byte, synthesizeIDs bool) (*ChatResponse, error) {
	var resp struct {
		Candidates []struct {
			Content      geminiContent `json:"content"`
			FinishReason string        `json:"finishReason"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, err
	}
	usage, err := ParseGeminiUsage(body)
	if err != nil {
		return nil, err
	}
	ir := &ChatResponse{Usage: usage}
	if len(resp.Candidates) == 0 {
		return ir, nil
	}
	c := resp.Candidates[0]
	switch c.FinishReason {
	case "STOP":
		ir.FinishReason = "stop"
	case "MAX_TOKENS":
		ir.FinishReason = "length"
	default:
		ir.FinishReason = c.FinishReason
	}
	var sb strings.Builder
	usedIDs := map[string]bool{}
	for _, part := range c.Content.Parts {
		if part.FunctionCall != nil && part.FunctionCall.ID != "" {
			usedIDs[part.FunctionCall.ID] = true
		}
	}
	for _, p := range c.Content.Parts {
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
			ir.ToolCalls = append(ir.ToolCalls, ToolCall{
				ID: id, Name: p.FunctionCall.Name, Arguments: args,
			})
		}
	}
	ir.Text = sb.String()
	if (ir.FinishReason == "" || ir.FinishReason == "stop") && len(ir.ToolCalls) > 0 && synthesizeIDs {
		ir.FinishReason = "tool_calls"
	}
	return ir, nil
}

// ParseGeminiStreamPayload extracts the IR delta of one streamGenerateContent
// SSE chunk. Later chunks carry the final usageMetadata; a functionCall part
// arrives complete (one fragment per call).
func ParseGeminiStreamPayload(payload []byte) (*ChatStreamEvent, error) {
	resp, err := parseGeminiChatResponse(payload, false)
	if err != nil {
		return nil, err
	}
	ev := &ChatStreamEvent{
		TextDelta:    resp.Text,
		FinishReason: resp.FinishReason,
		Usage:        resp.Usage,
	}
	for i, call := range resp.ToolCalls {
		ev.ToolCalls = append(ev.ToolCalls, ToolCallDelta{
			Index:    i,
			ID:       call.ID,
			Name:     call.Name,
			Fragment: call.Arguments,
		})
	}
	return ev, nil
}
