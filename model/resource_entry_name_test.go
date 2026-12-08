package model

import (
	"context"
	"errors"
	"strconv"
	"testing"
	"time"
)

func TestResourceEntryRenamePreservesPublicationAndIdentity(t *testing.T) {
	for _, provider := range []int{1, 3} {
		t.Run(strconv.Itoa(provider), func(t *testing.T) {
			newTestDB(t)
			seedEntryPublication(t)
			input := entryExportFixture()
			input.Channels[0].TypeCode = provider
			receipt := importEntry(t, input)
			publishEntry(t, receipt)
			id, _ := strconv.ParseInt(receipt.Bindings[0].GatewayChannelID, 10, 64)
			if err := DB.Model(&Channel{}).Where("id = ?", id).Updates(map[string]any{
				"protocol_probes":    `{"OpenAI|alpha":{"model":"alpha","protocol":"OpenAI","ok":true}}`,
				"model_observations": `{"alpha":{"name":"Observed model"}}`,
				"response_time":      42,
			}).Error; err != nil {
				t.Fatal(err)
			}
			readChannel := func() string {
				t.Helper()
				row := map[string]any{}
				if err := DB.Table("channels").Where("id = ?", id).Take(&row).Error; err != nil {
					t.Fatal(err)
				}
				delete(row, "name")
				return entryDigest(row)
			}
			beforeChannel := readChannel()
			readState := func() string {
				t.Helper()
				var owners []ResourceGatewayManagedChannel
				var routes []ResourceGatewayRoute
				var abilities []Ability
				var publications []ResourceGatewayPublication
				for _, rows := range []any{&owners, &routes, &abilities, &publications} {
					if err := DB.Find(rows).Error; err != nil {
						t.Fatal(err)
					}
				}
				return entryDigest([]any{owners, routes, abilities, publications})
			}
			beforeState := readState()
			var beforeKey string
			if err := DB.Table("channels").Select("key").Where("id = ?", id).Row().Scan(&beforeKey); err != nil {
				t.Fatal(err)
			}
			before, err := ReadResourceCatalog(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			for _, name := range []string{"Renamed upstream", "Renamed again"} {
				input.Revision++
				input.Channels[0].Name = name
				renamed := importEntry(t, input)
				if entryDigest(renamed.Bindings) != entryDigest(receipt.Bindings) {
					t.Fatal("rename replaced mapping")
				}
				ch, err := GetSatisfiedChannel("default", "alpha")
				if err != nil || ch.ID != id || ch.Name != name {
					t.Fatalf("rename lost routing or name: %v", err)
				}
				policy, managed, err := ReadResourceGatewayPolicy(context.Background(), id, "default", "alpha")
				if err != nil || !managed || policy == nil || policy.UpstreamModel() != "provider-alpha" {
					t.Fatal("rename lost exact upstream policy")
				}
				if readState() != beforeState {
					t.Fatal("rename changed publication, routes or abilities")
				}
				if readChannel() != beforeChannel {
					t.Fatal("rename changed non-name channel fields")
				}
				var afterKey string
				if err := DB.Table("channels").Select("key").Where("id = ?", id).Row().Scan(&afterKey); err != nil || afterKey != beforeKey {
					t.Fatal("rename rewrote credentials")
				}
				catalog, err := ReadResourceCatalog(context.Background())
				if err != nil || catalog.Snapshot.Channels[0].Name != name || entryDigest(catalog.Snapshot.Instances) != entryDigest(before.Snapshot.Instances) || entryDigest(catalog.Placements) != entryDigest(before.Placements) {
					t.Fatal("rename changed resource identity or placement")
				}
				if !importEntry(t, input).Duplicate {
					t.Fatal("rename was not idempotent")
				}
			}
			input.Channels[0].Name = "Unversioned rename"
			if _, err := ImportResourceEntries(context.Background(), "primary", input, time.Now()); !errors.Is(err, ErrResourceConflict) {
				t.Fatal("same-revision rename bypassed conflict protection")
			}
		})
	}
}

func TestResourceEntryRenameCannotHideRoutingChanges(t *testing.T) {
	for _, change := range []struct {
		name  string
		apply func(*ResourceEntryChannel)
	}{
		{"key", func(ch *ResourceEntryChannel) { ch.Keys = []string{"rotated-key"} }},
		{"provider", func(ch *ResourceEntryChannel) { ch.TypeCode = 45 }},
		{"api-version", func(ch *ResourceEntryChannel) { ch.APIVersion = "2024-10-21" }},
		{"protocol", func(ch *ResourceEntryChannel) { ch.Resources[0].EndpointTypes = []string{"openai", "openai-response"} }},
		{"address", func(ch *ResourceEntryChannel) { ch.BaseURL = "https://changed.invalid" }},
		{"upstream", func(ch *ResourceEntryChannel) { ch.Resources[0].UpstreamModel = "changed-model" }},
		{"context", func(ch *ResourceEntryChannel) { ch.Resources[0].ContextWindow = 64000 }},
		{"generation", func(ch *ResourceEntryChannel) { ch.EndpointGeneration = "endpoint-2" }},
		{"resource-generation", func(ch *ResourceEntryChannel) { ch.Resources[0].Generation = "resource-2" }},
		{"key-mode", func(ch *ResourceEntryChannel) { ch.KeyMode = "random" }},
		{"disabled", func(ch *ResourceEntryChannel) { ch.Enabled = false }},
		{"groups", func(ch *ResourceEntryChannel) { ch.Groups = []string{"default", "vip"} }},
	} {
		t.Run(change.name, func(t *testing.T) {
			newTestDB(t)
			seedEntryPublication(t)
			input := entryExportFixture()
			if change.name == "api-version" {
				input.Channels[0].TypeCode = 3
			}
			receipt := importEntry(t, input)
			publishEntry(t, receipt)
			input.Revision++
			input.Channels[0].Name = "Renamed with change"
			change.apply(&input.Channels[0])
			importEntry(t, input)
			if _, err := GetSatisfiedChannel("default", "alpha"); !errors.Is(err, ErrNoChannel) {
				t.Fatal("rename hid a routing-sensitive change")
			}
		})
	}
}
