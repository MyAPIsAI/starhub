package model

import (
	"context"
	"crypto/sha256"
	"fmt"
	"testing"

	"starhub/relay/channel"
	"starhub/relay/channel/azure"
)

func TestAzureChannelConfigurationAndStaleProbe(t *testing.T) {
	newTestDB(t)
	ch := &Channel{Name: "Azure", Type: channel.ChannelTypeAzure, Key: "azure-test-key", BaseURL: "https://example.invalid/openai/", Models: "deployment", Group: "default", Status: 1}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	if ch.APIVersion != azure.DefaultAPIVersion || ch.BaseURL != "https://example.invalid" {
		t.Fatalf("not normalized: %+v", ch)
	}
	old := *ch
	before, protected := ChannelEndpointGeneration(ch), UpstreamEndpointGeneration(ch)
	ch.APIVersion = "2024-10-21"
	if err := UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	if before == ChannelEndpointGeneration(ch) || protected == UpstreamEndpointGeneration(ch) {
		t.Fatal("version did not change connection identity")
	}
	if err := RecordChannelProtocolProbe(context.Background(), &old, ChannelProtocolProbe{Model: "deployment", Protocol: "OpenAI", OK: true}); err == nil {
		t.Fatal("stale version probe accepted")
	}
	read, err := GetChannelByID(ch.ID)
	if err != nil || read.APIVersion != "2024-10-21" {
		t.Fatalf("version not persisted: %v", err)
	}
}

func TestAzureFingerprintPreservesOtherProviders(t *testing.T) {
	ch := Channel{ID: 5, Type: 1, Key: "key", BaseURL: "https://example.invalid", Models: "model"}
	want := fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%d|%d|%s|%s", ch.ID, ch.Type, ch.BaseURL, ch.Key))))
	if ChannelEndpointGeneration(&ch) != want || entryChannelFingerprint(ch) != entryChannelLegacyFingerprint(ch) {
		t.Fatal("legacy fingerprints changed")
	}
	ch.Type = channel.ChannelTypeAzure
	first := entryChannelFingerprint(ch)
	ch.APIVersion = "2024-10-21"
	if first == entryChannelFingerprint(ch) {
		t.Fatal("Azure version omitted from import fingerprint")
	}
}

func TestAzureVersionColumnMigratesExistingSQLiteChannel(t *testing.T) {
	newTestDB(t)
	ch := &Channel{Name: "Legacy", Type: channel.ChannelTypeOpenAI, Key: "legacy-fixture-key", Models: "model", Group: "default", Status: 1}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	fingerprint := entryChannelFingerprint(*ch)
	if err := DB.Exec("ALTER TABLE channels DROP COLUMN api_version").Error; err != nil {
		t.Fatal(err)
	}
	if err := migrateDatabaseSchema(DB, &Channel{}); err != nil {
		t.Fatal(err)
	}
	read, err := GetChannelByID(ch.ID)
	if err != nil || read.APIVersion != "" || read.Key != ch.Key || entryChannelFingerprint(*read) != fingerprint {
		t.Fatalf("legacy channel changed during migration: %v", err)
	}
}
