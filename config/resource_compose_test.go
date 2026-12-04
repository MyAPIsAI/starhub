package config

import (
	"os"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestDedicatedResourceComposePairsFailureStreamWithReceiver(t *testing.T) {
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
	if gateway["ROUTING_HARD_FAILURE_STREAM_ENABLED"] != resource["ROUTING_HARD_FAILURE_DETECT_ENABLED"] {
		t.Fatal("sender and receiver activation diverge")
	}
	if gateway["ROUTING_PROTECTION_SOURCE"] != resource["ROUTING_PROTECTION_SOURCE"] || resource["ROUTING_HARD_FAILURE_CONTRACT"] != "attempt-http-v1" || resource["ROUTING_HARD_FAILURE_EXECUTE_ENABLED"] != "0" || resource["ROUTING_HARD_FAILURE_NODES"] == "" {
		t.Fatal("receiver trust or observation-only contract is incomplete")
	}
}
