package config

import (
	"errors"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
)

type ResourceEntryImport struct {
	BaseURL  string
	Token    string
	Source   string
	Interval time.Duration
	Timeout  time.Duration
}

// LoadResourceEntryImport keeps catalog export credentials separate from the
// service credential used by resource to call StarHub's telemetry endpoints.
func LoadResourceEntryImport(getenv func(string) string) (ResourceEntryImport, error) {
	cfg := ResourceEntryImport{BaseURL: strings.TrimRight(getenv("RESOURCE_ENTRY_IMPORT_URL"), "/"), Token: getenv("RESOURCE_ENTRY_IMPORT_TOKEN"), Source: getenv("RESOURCE_ENTRY_IMPORT_SOURCE"), Timeout: 30 * time.Second}
	if cfg.Source == "" {
		cfg.Source = "primary"
	}
	if !regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`).MatchString(cfg.Source) {
		return cfg, errors.New("RESOURCE_ENTRY_IMPORT_SOURCE must contain 1 to 64 ASCII letters, digits, underscores or hyphens")
	}
	if value := getenv("RESOURCE_ENTRY_IMPORT_INTERVAL"); value != "" && value != "0" {
		interval, err := time.ParseDuration(value)
		if err != nil || interval < time.Minute || interval > 24*time.Hour {
			return cfg, errors.New("RESOURCE_ENTRY_IMPORT_INTERVAL must be 0 or between 1m and 24h")
		}
		cfg.Interval = interval
	}
	if value := getenv("RESOURCE_ENTRY_IMPORT_TIMEOUT"); value != "" {
		timeout, err := time.ParseDuration(value)
		if err != nil || timeout < time.Second || timeout > 2*time.Minute {
			return cfg, errors.New("RESOURCE_ENTRY_IMPORT_TIMEOUT must be between 1s and 2m")
		}
		cfg.Timeout = timeout
	}
	if cfg.BaseURL == "" && cfg.Token == "" && cfg.Interval == 0 {
		return cfg, nil
	}
	base, err := url.Parse(cfg.BaseURL)
	if err != nil || base.Hostname() == "" || (base.Scheme != "http" && base.Scheme != "https") || base.User != nil || base.RawQuery != "" || base.Fragment != "" || strings.TrimSpace(cfg.BaseURL) != cfg.BaseURL {
		return cfg, errors.New("RESOURCE_ENTRY_IMPORT_URL must be an HTTP(S) resource base URL without credentials, query or fragment")
	}
	if len(cfg.Token) < 24 || len(cfg.Token) > 4096 || strings.ContainsFunc(cfg.Token, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
		return cfg, errors.New("RESOURCE_ENTRY_IMPORT_TOKEN must be a raw export token of 24 to 4096 non-whitespace characters")
	}
	return cfg, nil
}
