package model

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func entryExportFixture() ResourceEntryExport {
	return ResourceEntryExport{Schema: 1, Revision: 1, GeneratedAt: time.Now().UTC(), Channels: []ResourceEntryChannel{{ID: 100000, Name: "Entry upstream", TypeCode: 1, BaseURL: "https://example.invalid", Enabled: true, Groups: []string{"default"}, KeyMode: "polling", EndpointGeneration: "endpoint-1", Keys: []string{"entry-secret"}, Resources: []ResourceEntryResource{{ModelName: "alpha", UpstreamModel: "provider-alpha", RouteKey: "100000:alpha", Enabled: true, Groups: []string{"default"}, EndpointTypes: []string{"openai"}, Generation: "resource-1"}}}}}
}

func TestResourceEntryProviderMapping(t *testing.T) {
	for _, tc := range []struct {
		external, internal int
		protocol, endpoint string
	}{{1, 1, "OpenAI", "openai"}, {14, 14, "Anthropic", "anthropic"}, {24, 25, "Gemini", "gemini"}, {25, 24, "OpenAI", "openai"}, {26, 26, "OpenAI", "openai"}, {43, 45, "OpenAI", "openai"}, {45, 32, "OpenAI", "openai"}} {
		input := entryExportFixture()
		input.Channels[0].TypeCode = tc.external
		input.Channels[0].Resources[0].EndpointTypes = []string{tc.endpoint}
		plan, err := prepareResourceEntry("primary", input, time.Now())
		if err != nil {
			t.Fatalf("provider %d: %v", tc.external, err)
		}
		if plan.channels[0].Type != tc.internal || plan.snapshot.Instances[0].Protocols[0] != tc.protocol || plan.channels[0].KeyMode != KeyModeRoundRobin {
			t.Fatalf("incorrect provider mapping for %d", tc.external)
		}
		if plan.placements[plan.snapshot.Instances[0].ID].Enabled {
			t.Fatal("import must not grant routing")
		}
		input.Channels[0].BaseURL = ""
		input.Channels[0].HeaderOverride = " { } "
		defaults, err := prepareResourceEntry("primary", input, time.Now())
		if err != nil || defaults.channels[0].BaseURL == "" {
			t.Fatalf("provider %d default base missing: %v", tc.external, err)
		}
		if tc.external == 43 && defaults.channels[0].BaseURL != "https://api.deepseek.com/v1" {
			t.Fatal("DeepSeek API prefix lost")
		}
	}
	if _, ok := ResourceEntryChannelType(42); ok {
		t.Fatal("resource Mistral must not become StarHub Vertex")
	}
}

func TestResourceEntryRejectsIncompleteAndUnsupportedSemantics(t *testing.T) {
	cases := map[string]func(*ResourceEntryExport){
		"schema":            func(e *ResourceEntryExport) { e.Schema = 2 },
		"keyErrors":         func(e *ResourceEntryExport) { e.KeyErrors = 1 },
		"missing channels":  func(e *ResourceEntryExport) { e.Channels = nil },
		"future":            func(e *ResourceEntryExport) { e.GeneratedAt = time.Now().Add(time.Hour) },
		"provider":          func(e *ResourceEntryExport) { e.Channels[0].TypeCode = 42 },
		"proxy":             func(e *ResourceEntryExport) { e.Channels[0].Proxy = "http://proxy.invalid" },
		"headers":           func(e *ResourceEntryExport) { e.Channels[0].HeaderOverride = `{"X-Test":"value"}` },
		"no keys":           func(e *ResourceEntryExport) { e.Channels[0].Keys = []string{} },
		"multiline key":     func(e *ResourceEntryExport) { e.Channels[0].Keys[0] = "line1\nline2" },
		"base credentials":  func(e *ResourceEntryExport) { e.Channels[0].BaseURL = "https://user:pass@example.invalid" },
		"duplicate channel": func(e *ResourceEntryExport) { e.Channels = append(e.Channels, e.Channels[0]) },
		"duplicate model": func(e *ResourceEntryExport) {
			e.Channels[0].Resources = append(e.Channels[0].Resources, e.Channels[0].Resources[0])
		},
		"route identity": func(e *ResourceEntryExport) { e.Channels[0].Resources[0].RouteKey = "different" },
		"rpm":            func(e *ResourceEntryExport) { e.Channels[0].Resources[0].RPMLimit = 1 },
		"tpm":            func(e *ResourceEntryExport) { e.Channels[0].Resources[0].TPMLimit = 1 },
		"concurrency":    func(e *ResourceEntryExport) { e.Channels[0].Resources[0].ConcurrencyLimit = 1 },
		"output":         func(e *ResourceEntryExport) { e.Channels[0].Resources[0].MaxOutputTokens = 1 },
		"context":        func(e *ResourceEntryExport) { e.Channels[0].Resources[0].ContextWindow = -1 },
		"endpoint":       func(e *ResourceEntryExport) { e.Channels[0].Resources[0].EndpointTypes = []string{"unknown"} },
		"mixed protocol": func(e *ResourceEntryExport) {
			e.Channels[0].Resources[0].EndpointTypes = []string{"openai", "anthropic"}
		},
		"invalid groups": func(e *ResourceEntryExport) { e.Channels[0].Resources[0].Groups = []string{"default", "default"} },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			input := entryExportFixture()
			mutate(&input)
			_, err := prepareResourceEntry("primary", input, time.Now())
			if !errors.Is(err, ErrInvalidResource) {
				t.Fatalf("expected validation failure, got %v", err)
			}
			if strings.Contains(err.Error(), "entry-secret") {
				t.Fatal("credential leaked in error")
			}
		})
	}
}

func TestResourceEntryTimestampDoesNotChangeContentDigest(t *testing.T) {
	input := entryExportFixture()
	first, err := prepareResourceEntry("primary", input, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	input.GeneratedAt = input.GeneratedAt.Add(-time.Second)
	second, err := prepareResourceEntry("primary", input, time.Now())
	if err != nil || first.digest != second.digest {
		t.Fatal("response timestamp changed configuration identity")
	}
	input.Channels[0].Keys[0] = "rotated-secret"
	third, err := prepareResourceEntry("primary", input, time.Now())
	if err != nil || first.digest == third.digest {
		t.Fatal("credential rotation did not change identity")
	}
}
