package config

import (
	"strings"
	"testing"
	"time"
)

func TestResourceEntryImportConfiguration(t *testing.T) {
	values := map[string]string{}
	get := func(key string) string { return values[key] }
	if cfg, err := LoadResourceEntryImport(get); err != nil || cfg.BaseURL != "" || cfg.Interval != 0 {
		t.Fatalf("default configuration: %v", err)
	}
	values["RESOURCE_ENTRY_IMPORT_URL"] = "http://resource:3001/"
	values["RESOURCE_ENTRY_IMPORT_TOKEN"] = strings.Repeat("x", 32)
	values["RESOURCE_ENTRY_IMPORT_INTERVAL"] = "5m"
	if cfg, err := LoadResourceEntryImport(get); err != nil || cfg.BaseURL != "http://resource:3001" || cfg.Interval != 5*time.Minute {
		t.Fatalf("valid configuration: %v", err)
	}
	for _, tc := range []struct{ key, value string }{{"RESOURCE_ENTRY_IMPORT_URL", "http://user:pass@resource:3001"}, {"RESOURCE_ENTRY_IMPORT_URL", "http://resource:3001?q=token"}, {"RESOURCE_ENTRY_IMPORT_URL", "file:///tmp/export"}, {"RESOURCE_ENTRY_IMPORT_TOKEN", "short"}, {"RESOURCE_ENTRY_IMPORT_TOKEN", strings.Repeat("x", 32) + "\n"}, {"RESOURCE_ENTRY_IMPORT_SOURCE", "bad:source"}, {"RESOURCE_ENTRY_IMPORT_INTERVAL", "1s"}, {"RESOURCE_ENTRY_IMPORT_INTERVAL", "48h"}, {"RESOURCE_ENTRY_IMPORT_TIMEOUT", "0"}} {
		original := values[tc.key]
		values[tc.key] = tc.value
		if _, err := LoadResourceEntryImport(get); err == nil {
			t.Fatalf("invalid %s accepted", tc.key)
		}
		values[tc.key] = original
	}
}
