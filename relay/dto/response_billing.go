package dto

import (
	"encoding/json"
	"starhub/common"
	"strings"
)

func ResponsesBillingFacts(output json.RawMessage, status, reason, code, text string, complete bool) common.ResponseBillingFacts {
	filtered := common.FilteredFinish(reason) || common.FilteredProviderCode(code)
	return common.ResponseBillingFacts{Observed: true, Complete: complete, HasOutput: strings.TrimSpace(text) != "" || responseOutputPresent(output), Filtered: filtered, Interrupted: !complete || status == "cancelled"}
}

func TaskResponseBillingFacts(result *TaskResult) common.ResponseBillingFacts {
	facts := common.ResponseBillingFacts{Observed: IsTerminalTaskStatus(result.Status), Complete: IsTerminalTaskStatus(result.Status), Filtered: common.FilteredProviderCode(result.FailureCode), Interrupted: result.Status == TaskStatusCancelled}
	for _, output := range result.Outputs {
		if strings.TrimSpace(output) != "" {
			facts.HasOutput = true
		}
	}
	return facts
}

func claudeBlockHasOutput(kind, text, thinking, signature, data string) bool {
	switch kind {
	case "text":
		return strings.TrimSpace(text) != ""
	case "thinking", "redacted_thinking":
		return strings.TrimSpace(thinking+signature+data) != ""
	default:
		return true
	}
}

func openAIMessageHasOutput(message *openAIWireMessage) bool {
	refusal := ""
	if message.Refusal != nil {
		refusal = *message.Refusal
	}
	if strings.TrimSpace(ContentText(message.Content)+ContentText(message.ReasoningContent)+ContentText(message.Reasoning)+refusal) != "" || len(message.ToolCalls) > 0 {
		return true
	}
	var parts []struct {
		Refusal string `json:"refusal"`
	}
	if json.Unmarshal(message.Content, &parts) == nil {
		for _, part := range parts {
			if strings.TrimSpace(part.Refusal) != "" {
				return true
			}
		}
	}
	var audio struct {
		Data       string `json:"data"`
		Transcript string `json:"transcript"`
	}
	return json.Unmarshal(message.Audio, &audio) == nil && (audio.Data != "" || strings.TrimSpace(audio.Transcript) != "")
}

func GeminiResponseHasOutput(result GeminiResult) bool {
	for _, candidate := range result.Candidates {
		var content struct {
			Parts []map[string]json.RawMessage `json:"parts"`
		}
		if json.Unmarshal(candidate.Content, &content) != nil {
			if len(candidate.Content) > 0 {
				return true
			}
			continue
		}
		for _, part := range content.Parts {
			for key, raw := range part {
				if key == "thought" {
					continue
				}
				if key == "inlineData" || key == "inline_data" || key == "fileData" || key == "file_data" {
					var media struct {
						Data     string `json:"data"`
						URI      string `json:"fileUri"`
						SnakeURI string `json:"file_uri"`
					}
					if json.Unmarshal(raw, &media) == nil && (media.Data != "" || media.URI != "" || media.SnakeURI != "") {
						return true
					}
					continue
				}
				var value string
				if json.Unmarshal(raw, &value) == nil {
					if strings.TrimSpace(value) != "" {
						return true
					}
					continue
				}
				value = strings.TrimSpace(string(raw))
				if value != "" && value != "null" && value != "{}" && value != "[]" {
					return true
				}
			}
		}
	}
	return false
}

func ImageResponseBillingFacts(body []byte, count int, parsed bool) common.ResponseBillingFacts {
	var response struct {
		Error *struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	filtered := json.Unmarshal(body, &response) == nil && response.Error != nil && common.FilteredProviderCode(response.Error.Code)
	return common.ResponseBillingFacts{Observed: parsed || filtered, Complete: parsed || filtered, HasOutput: count > 0, Filtered: filtered}
}

func responseOutputPresent(raw json.RawMessage) bool {
	if len(raw) == 0 || string(raw) == "null" {
		return false
	}
	var items []struct {
		Type    string `json:"type"`
		Content []struct {
			Type    string `json:"type"`
			Text    string `json:"text"`
			Refusal string `json:"refusal"`
		} `json:"content"`
		Summary []struct {
			Text string `json:"text"`
		} `json:"summary"`
		Encrypted string `json:"encrypted_content"`
	}
	if json.Unmarshal(raw, &items) != nil {
		return true
	}
	for _, item := range items {
		switch item.Type {
		case "message":
			for _, part := range item.Content {
				if strings.TrimSpace(part.Text+part.Refusal) != "" || part.Type != "output_text" && part.Type != "refusal" {
					return true
				}
			}
		case "reasoning":
			if item.Encrypted != "" {
				return true
			}
			for _, part := range item.Summary {
				if strings.TrimSpace(part.Text) != "" {
					return true
				}
			}
		default:
			return true
		}
	}
	return false
}
