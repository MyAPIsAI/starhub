package service

import (
	"encoding/json"
	"fmt"
	"html"
	"regexp"
	"strings"

	"starhub/model"
)

var officialCodeRE = regexp.MustCompile(`(?is)<pre\b[^>]*>(.*?)</pre>`)
var officialScriptRE = regexp.MustCompile(`(?is)<(?:script|style)\b[^>]*>.*?</(?:script|style)>`)

func officialVisibleText(body string) string {
	body = officialScriptRE.ReplaceAllString(body, "")
	if at := strings.Index(body, `id="content"`); at >= 0 {
		body = body[at:]
	}
	return strings.Join(strings.Fields(html.UnescapeString(htmlTagRE.ReplaceAllString(body, " "))), " ")
}

func parseOfficialModalities(record *model.OfficialModelData, body []byte) ([]string, []string, error) {
	errEvidence := fmt.Errorf("official model modality evidence changed")
	var code []string
	for _, block := range officialCodeRE.FindAllSubmatch(body, -1) {
		code = append(code, html.UnescapeString(htmlTagRE.ReplaceAllString(string(block[1]), "")))
	}
	if record.Provider == "deepseek" {
		for _, block := range code {
			var response struct {
				Data []ChannelModelInfo `json:"data"`
			}
			if json.Unmarshal([]byte(block), &response) != nil {
				continue
			}
			for _, entry := range response.Data {
				if entry.ID == record.ID {
					if model.ModelTypeFromModalities(entry.InputModalities, entry.OutputModalities) == "" {
						return nil, nil, errEvidence
					}
					return entry.InputModalities, entry.OutputModalities, nil
				}
			}
		}
		return nil, nil, errEvidence
	}
	visible := strings.ToLower(officialVisibleText(string(body)))
	if !strings.Contains(visible, record.ID) {
		return nil, nil, errEvidence
	}
	pageMatches := false
	for _, heading := range regexp.MustCompile(`(?is)<h1\b[^>]*>(.*?)</h1>`).FindAllSubmatch(body, -1) {
		if strings.ReplaceAll(strings.ToLower(officialVisibleText(string(heading[1]))), " ", "-") == record.ID {
			pageMatches = true
		}
	}
	if !pageMatches {
		return nil, nil, errEvidence
	}
	// Read explicit modality cards before considering model-scoped API examples.
	card := func(label string) []string {
		pattern := `(?is)<h[1-6][^>]*>\s*` + label + `\s*</h[1-6]>\s*<div[^>]*>\s*<span[^>]*>([^<]+)</span>`
		match := regexp.MustCompile(pattern).FindSubmatch(body)
		if len(match) != 2 {
			return nil
		}
		return strings.FieldsFunc(strings.ToLower(string(match[1])), func(r rune) bool { return r == ',' || r == '/' || r == ' ' || r == '\n' })
	}
	input, output := card(`Input Modalities`), card(`Output Modalitie[s]?`)
	if len(input) > 0 || len(output) > 0 {
		if model.ModelTypeFromModalities(input, output) == "" {
			return nil, nil, errEvidence
		}
		return input, output, nil
	}
	// These adapters derive evidence from the exact model's executable examples.
	// Missing/changed examples leave the prior source stale instead of refreshing it.
	textOutput := false
	inputs := map[string]bool{}
	for _, block := range code {
		compact := regexp.MustCompile(`\s+`).ReplaceAllString(block, "")
		if !strings.Contains(compact, `"`+record.ID+`"`) && !strings.Contains(compact, `'`+record.ID+`'`) {
			continue
		}
		if strings.Contains(compact, "print(completion.choices[0].message.content)") || strings.Contains(compact, `print(delta.content,end=""`) {
			textOutput = true
		}
		if strings.Contains(compact, `"role":"user"`) || strings.Contains(compact, `'role':'user'`) {
			inputs["text"] = true
		}
		for _, match := range regexp.MustCompile(`["']type["']:["']([^"']+)["']`).FindAllStringSubmatch(compact, -1) {
			switch match[1] {
			case "text":
				inputs["text"] = true
			case "image_url":
				inputs["image"] = true
			case "video_url":
				inputs["video"] = true
			case "json_schema", "object", "string":
			default:
				if strings.HasSuffix(match[1], "_url") || strings.HasPrefix(match[1], "input_") {
					return nil, nil, errEvidence
				}
			}
		}
	}
	if record.Provider == "zai" {
		declared := regexp.MustCompile(regexp.QuoteMeta(record.ID) + ` currently supports ([a-z-]+) inputs`).FindStringSubmatch(visible)
		if len(declared) != 2 || declared[1] != "text-only" {
			return nil, nil, errEvidence
		}
		inputs = map[string]bool{"text": true}
	} else if record.Provider != "kimi" {
		return nil, nil, errEvidence
	}
	if !textOutput {
		return nil, nil, errEvidence
	}
	for _, modality := range []string{"text", "image", "audio", "video"} {
		if inputs[modality] {
			input = append(input, modality)
		}
	}
	if len(input) == 0 {
		return nil, nil, errEvidence
	}
	return input, []string{"text"}, nil
}
