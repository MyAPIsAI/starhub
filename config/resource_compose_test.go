package config

import (
	"os"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestResourceComposeUsesGatewayManagedAlertDefaults(t *testing.T) {
	raw, err := os.ReadFile("../docker-compose.resource.yml")
	if err != nil {
		t.Fatal(err)
	}
	var compose struct {
		Services map[string]struct {
			Environment map[string]string `yaml:"environment"`
		} `yaml:"services"`
	}
	if err := yaml.Unmarshal(raw, &compose); err != nil {
		t.Fatal(err)
	}
	gateway, resource := compose.Services["starhub"].Environment, compose.Services["resource"].Environment
	for _, env := range []map[string]string{gateway, resource} {
		for key := range env {
			if strings.HasPrefix(key, "ROUTING_HARD_FAILURE_") && key != "ROUTING_HARD_FAILURE_NODES" {
				t.Fatalf("deployment duplicates an alert option: %s", key)
			}
		}
	}
	if gateway["RESOURCE_CATALOG_NOTIFY_URL"] == "" || gateway["ROUTING_PROTECTION_SOURCE"] != resource["ROUTING_PROTECTION_SOURCE"] || resource["METRIC_AUTHORIZATION"] == "" || resource["ROUTING_HARD_FAILURE_NODES"] == "" {
		t.Fatal("receiver identity or gateway destination missing")
	}
}
