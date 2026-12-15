package model

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

// LocalizedText stores optional translations keyed by supported UI language.
type LocalizedText map[string]string

var ErrInvalidLocalizedText = errors.New("invalid localized text")

// NormalizeLocalizedText preserves nil so callers can distinguish omission
// from an explicit request to clear the translations.
func NormalizeLocalizedText(values LocalizedText, limit int) (LocalizedText, error) {
	if values == nil {
		return nil, nil
	}
	result := make(LocalizedText, len(values))
	for language, text := range values {
		switch language {
		case "zh", "en", "ar", "ko":
		default:
			return nil, fmt.Errorf("%w: unsupported translation language %q", ErrInvalidLocalizedText, language)
		}
		text = strings.TrimSpace(text)
		if utf8.RuneCountInString(text) > limit {
			return nil, fmt.Errorf("%w: %s translation must not exceed %d characters", ErrInvalidLocalizedText, language, limit)
		}
		if text != "" {
			result[language] = text
		}
	}
	return result, nil
}
