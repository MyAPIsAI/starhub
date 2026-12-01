package dto

import (
	"encoding/json"
	"strings"
)

// Gemini thinking mapping follows Google's documented model families (the
// same capability table new-api uses): the 2.5 family takes a token budget,
// Gemini 3/4 and the -latest aliases take a thinkingLevel, and image/audio
// variants are not configurable. Efforts become budgets on 2.5 following
// Google's OpenAI-compatibility mapping (low 1024 / medium 8192 / high 24576).

type geminiThinkingKind int

const (
	geminiThinkingUnknown geminiThinkingKind = iota
	geminiThinkingNotConfigurable
	geminiThinkingBudget
	geminiThinkingLevel
)

type geminiThinkingCapabilities struct {
	kind        geminiThinkingKind
	minBudget   int
	maxBudget   int
}

func geminiThinkingCapabilitiesFor(model string) geminiThinkingCapabilities {
	model = strings.ToLower(model)
	switch {
	// Image and audio variants are not configurable: these exclusions must
	// precede the broad 2.5 family branch.
	case strings.HasPrefix(model, "gemini-2.5-flash-image"),
		strings.Contains(model, "-tts"),
		strings.Contains(model, "-native-audio"),
		strings.Contains(model, "-live"):
		return geminiThinkingCapabilities{kind: geminiThinkingNotConfigurable}
	case strings.HasPrefix(model, "gemini-2.5-pro"):
		return geminiThinkingCapabilities{kind: geminiThinkingBudget, minBudget: 128, maxBudget: 32768}
	case strings.HasPrefix(model, "gemini-2.5-flash-lite"):
		return geminiThinkingCapabilities{kind: geminiThinkingBudget, minBudget: 512, maxBudget: 24576}
	case strings.HasPrefix(model, "gemini-2.5-"):
		return geminiThinkingCapabilities{kind: geminiThinkingBudget, minBudget: 0, maxBudget: 24576}
	case strings.HasPrefix(model, "gemini-3"),
		strings.HasPrefix(model, "gemini-4-"),
		model == "gemini-flash-latest",
		model == "gemini-flash-lite-latest",
		model == "gemini-pro-latest":
		return geminiThinkingCapabilities{kind: geminiThinkingLevel}
	default:
		return geminiThinkingCapabilities{kind: geminiThinkingUnknown}
	}
}

// geminiLevelForEffort clamps an effort onto the levels the model accepts:
// the 3-pro family takes low/high only, the 3.1-pro aliases lack minimal,
// everything else passes minimal (as low) / low / medium / high through.
func geminiLevelForEffort(model, effort string) string {
	switch {
	case strings.HasPrefix(model, "gemini-3-pro") && !strings.HasPrefix(model, "gemini-3.1-pro"):
		if effort == "minimal" || effort == "low" {
			return "low"
		}
		return "high"
	case strings.HasPrefix(model, "gemini-3.1-pro"), model == "gemini-pro-latest":
		if effort == "minimal" {
			return "low"
		}
		return effort
	}
	if effort == "minimal" {
		return "low"
	}
	return effort
}

// normalizeReasoningEffort lowercases and keeps only the portable effort
// vocabulary; anything else is dropped (the provider default applies).
func normalizeReasoningEffort(effort string) string {
	switch strings.ToLower(strings.TrimSpace(effort)) {
	case "minimal":
		return "minimal"
	case "low":
		return "low"
	case "medium":
		return "medium"
	case "high":
		return "high"
	}
	return ""
}

// ReasoningEffortFromBudget classifies a token budget onto the portable
// effort vocabulary (thresholds mirror new-api's EffortFromBudget).
func ReasoningEffortFromBudget(budget int64) string {
	if budget == 0 {
		return "minimal"
	}
	if budget < 0 {
		return ""
	}
	if budget <= 1024 {
		return "low"
	}
	if budget <= 8192 {
		return "medium"
	}
	return "high"
}

// GeminiThinkingConfigForModel renders the IR reasoning effort as the
// thinkingConfig the target model accepts. The second return is false when
// the model family is unknown or not configurable: the caller then leaves
// the provider default in place instead of guessing a control the upstream
// would reject.
func GeminiThinkingConfigForModel(model, effort string) (map[string]any, bool) {
	effort = normalizeReasoningEffort(effort)
	if effort == "" {
		return nil, false
	}
	capabilities := geminiThinkingCapabilitiesFor(model)
	switch capabilities.kind {
	case geminiThinkingBudget:
		budget := geminiBudgetForEffort(effort, capabilities)
		return map[string]any{"thinkingBudget": budget}, true
	case geminiThinkingLevel:
		return map[string]any{"thinkingLevel": geminiLevelForEffort(model, effort)}, true
	default:
		return nil, false
	}
}

// geminiBudgetForEffort maps an effort onto the model's budget range
// following Google's OpenAI-compatible mapping.
func geminiBudgetForEffort(effort string, capabilities geminiThinkingCapabilities) int {
	budget := 1024
	switch effort {
	case "minimal", "low":
		budget = 1024
	case "medium":
		budget = 8192
	case "high":
		budget = 24576
	}
	if budget > capabilities.maxBudget {
		budget = capabilities.maxBudget
	}
	if budget < capabilities.minBudget {
		budget = capabilities.minBudget
	}
	return budget
}

// ReasoningEffortFromGeminiThinking reads a native thinkingConfig (either
// lowerCamelCase or snake_case) onto the portable effort vocabulary. Budget
// -1 means "let the model decide" and maps to no effort.
func ReasoningEffortFromGeminiThinking(raw json.RawMessage) string {
	if len(raw) == 0 || strings.TrimSpace(string(raw)) == "null" {
		return ""
	}
	var config struct {
		ThinkingBudget  *int64 `json:"thinkingBudget"`
		ThinkingBudget2 *int64 `json:"thinking_budget"`
		ThinkingLevel   string `json:"thinkingLevel"`
		ThinkingLevel2  string `json:"thinking_level"`
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		return ""
	}
	budget := config.ThinkingBudget
	if budget == nil {
		budget = config.ThinkingBudget2
	}
	if budget != nil {
		if *budget < 0 {
			return ""
		}
		return ReasoningEffortFromBudget(*budget)
	}
	level := config.ThinkingLevel
	if level == "" {
		level = config.ThinkingLevel2
	}
	return normalizeReasoningEffort(level)
}
