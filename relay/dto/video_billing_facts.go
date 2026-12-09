package dto

import (
	"encoding/json"
	"errors"
	"strconv"
)

// VideoTokenFacts preserves missing totals for explicit output-only contracts.
func VideoTokenFacts(raw json.RawMessage) (map[string]string, error) {
	result := map[string]string{}
	if len(raw) == 0 || string(raw) == "null" {
		return result, nil
	}
	var values map[string]json.RawMessage
	if json.Unmarshal(raw, &values) != nil || values == nil {
		return nil, errors.New("invalid video token facts")
	}
	for canonical, alias := range map[string]string{"prompt_tokens": "input_tokens", "completion_tokens": "output_tokens"} {
		var measured *int64
		for _, name := range []string{canonical, alias} {
			value, exists := values[name]
			if !exists || string(value) == "null" {
				continue
			}
			var number int64
			if json.Unmarshal(value, &number) != nil || number < 0 || number > maxTaskTokens {
				return nil, errors.New("invalid video token quantity")
			}
			if measured != nil && *measured != number {
				return nil, errors.New("conflicting video token quantities")
			}
			measured = &number
		}
		if measured != nil {
			result[canonical] = strconv.FormatInt(*measured, 10)
		}
	}
	return result, nil
}
