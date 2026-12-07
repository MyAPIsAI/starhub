package model

import (
	"strings"
	"unicode"
)

// ChannelModelObservation is unverified discovery evidence for display only.
// It never changes routing capabilities, billing, or official identity.
type ChannelModelObservation struct {
	Name             string   `json:"name,omitempty"`
	InputModalities  []string `json:"input_modalities,omitempty"`
	OutputModalities []string `json:"output_modalities,omitempty"`
	ContextWindow    int64    `json:"context_window,omitempty"`
	MaxOutputTokens  int64    `json:"max_output_tokens,omitempty"`
}

func CleanChannelModelObservations(names string, raw map[string]ChannelModelObservation) map[string]ChannelModelObservation {
	var kept map[string]ChannelModelObservation
	for _, id := range SplitList(names) {
		v, ok := raw[id]
		if !ok {
			continue
		}
		if len(v.Name) > 256 || strings.ContainsFunc(v.Name, unicode.IsControl) {
			v.Name = ""
		}
		v.InputModalities = cleanModalities(v.InputModalities)
		v.OutputModalities = cleanModalities(v.OutputModalities)
		if v.ContextWindow < 0 || v.ContextWindow > maxModelMetadataRevision {
			v.ContextWindow = 0
		}
		if v.MaxOutputTokens < 0 || v.MaxOutputTokens > maxModelMetadataRevision {
			v.MaxOutputTokens = 0
		}
		if kept == nil {
			kept = map[string]ChannelModelObservation{}
		}
		kept[id] = v
	}
	return kept
}

func cleanModalities(values []string) []string {
	var out []string
	seen := map[string]bool{}
	for _, v := range values {
		if (v == "text" || v == "image" || v == "audio" || v == "video") && !seen[v] {
			out = append(out, v)
			seen[v] = true
		}
	}
	return out
}

func ModelTypeFromModalities(input, output []string) string {
	if len(input) == 0 || len(output) != 1 {
		return ""
	}
	for _, v := range input {
		if v != "text" && v != "image" && v != "audio" && v != "video" {
			return ""
		}
	}
	switch output[0] {
	case "text", "image", "audio", "video":
		return output[0]
	}
	return ""
}
