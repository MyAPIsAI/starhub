package model

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"starhub/setting"
	"strings"
	"testing"
)

func identifierFixture(t *testing.T) *Channel {
	t.Helper()
	groupConfigurationDB(t)
	ch := &Channel{Name: "Rename fixture", Type: 1, Models: "typo,other", Group: "default", Status: 1, ModelCapabilities: map[string]string{"typo": "text"}}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	if err := UpsertModelMeta(&ModelMeta{Model: "typo", DisplayName: "Visible model", Description: "Retain metadata", MaxInput: 8192}); err != nil {
		t.Fatal(err)
	}
	for key, value := range map[string]string{setting.OptionKeyModelRatio: `{"typo":2}`, setting.OptionKeyCompletionRatio: `{"typo":4}`, setting.OptionKeyModelTimePricing: `{"typo":{"timezone":"UTC","windows":[{"id":"all","label":"All","days":[0,1,2,3,4,5,6],"start":"00:00","end":"24:00","multiplier":2}]}}`} {
		if _, err := SaveOption(key, value, 1); err != nil {
			t.Fatal(err)
		}
	}
	for _, token := range []*Token{{ID: 1, Key: "fixture-1", KeyHash: "fixture-1", ModelLimits: "typo", SmartCandidates: "typo"}, {ID: 2, Key: "fixture-2", KeyHash: "fixture-2", ModelLimits: "other"}} {
		if err := DB.Create(token).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := DB.Create(&RoutingChain{TokenID: 1, Group: "default", ChainHash: "fixture", Model: "typo"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := DB.Create(&RegionProfile{ID: "fixture", Name: "Fixture", AllowedModels: "typo"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := DB.Create(&Log{ID: 10, Model: "typo", RequestedModel: "typo", BillingEvidence: "frozen"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := DB.Create(&Task{ID: 20, Model: "typo", RequestedModel: "typo", Status: "succeeded", PricingMeta: "frozen"}).Error; err != nil {
		t.Fatal(err)
	}
	return ch
}
func TestModelIdentifierMigratesCurrentReferencesAndKeepsHistory(t *testing.T) {
	ch := identifierFixture(t)
	ctx := context.Background()
	plan, err := PreviewModelIdentifier(ctx, "typo", "corrected")
	if err != nil {
		t.Fatal(err)
	}
	if plan.Channels != 1 || plan.Tokens != 1 || plan.Regions != 1 || plan.RoutingChains != 1 {
		t.Fatalf("impact: %+v", plan)
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1); err != nil {
		t.Fatal(err)
	}
	meta, found, err := GetModelMeta("corrected")
	if err != nil || !found || meta.Description != "Retain metadata" || meta.MaxInput != 8192 || meta.DisplayName != "Visible model" {
		t.Fatalf("metadata %+v %v", meta, err)
	}
	if _, found, _ := GetModelMeta("typo"); found {
		t.Fatal("old catalog entry remains")
	}
	var channel Channel
	DB.First(&channel, ch.ID)
	if channel.Models != "corrected,other" {
		t.Fatalf("channel %+v", channel)
	}
	var abilityCount int64
	DB.Model(&Ability{}).Where("model = ?", "corrected").Count(&abilityCount)
	if abilityCount != 1 {
		t.Fatal("ability not migrated")
	}
	var one, two Token
	DB.First(&one, 1)
	DB.First(&two, 2)
	if one.ModelLimits != "typo,corrected" || one.SmartCandidates != "corrected" || one.Revision != 1 || two.ModelLimits != "other" || two.Revision != 0 {
		t.Fatalf("authorization changed incorrectly: %+v %+v", one, two)
	}
	var region RegionProfile
	DB.First(&region, "id = ?", "fixture")
	if region.AllowedModels != "typo,corrected" || region.Revision != 1 {
		t.Fatal("region allowlist not migrated")
	}
	var chain RoutingChain
	DB.First(&chain)
	if chain.Model != "corrected" {
		t.Fatal("chain not migrated")
	}
	var log Log
	DB.First(&log, 10)
	var task Task
	DB.First(&task, 20)
	if log.Model != "typo" || log.RequestedModel != "typo" || log.BillingEvidence != "frozen" || task.Model != "typo" || task.PricingMeta != "frozen" {
		t.Fatal("historical identity changed")
	}
	if got := setting.ModelRatioValue("corrected"); got != 2 {
		t.Fatalf("loaded price %v", got)
	}
	if got := setting.CompletionRatioValue("corrected"); got != 4 {
		t.Fatalf("loaded completion %v", got)
	}
	for _, key := range plan.PricingOptions {
		raw, _, err := GetOption(key)
		if err != nil {
			t.Fatal(err)
		}
		var entries map[string]json.RawMessage
		json.Unmarshal([]byte(raw), &entries)
		if _, exists := entries["corrected"]; !exists {
			t.Fatalf("%s missing target", key)
		}
		if _, exists := entries["typo"]; exists {
			t.Fatalf("%s retains current old ID", key)
		}
	}
	var changes []ModelIdentifierChange
	DB.Find(&changes)
	if len(changes) != 1 || changes[0].Digest != plan.Digest {
		t.Fatal("durable correction audit missing")
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1); err != nil {
		t.Fatalf("committed retry did not return receipt: %v", err)
	}
}
func TestModelIdentifierRejectsCollisionStalePlanAndPendingWork(t *testing.T) {
	identifierFixture(t)
	ctx := context.Background()
	if _, err := PreviewModelIdentifier(ctx, "typo", "other"); err == nil {
		t.Fatal("existing target accepted")
	}
	for _, invalid := range []string{"typo", "myapis-auto", "veyra-auto", "bad,id", "bad\nname", " target"} {
		if _, err := PreviewModelIdentifier(ctx, "typo", invalid); err == nil {
			t.Fatalf("invalid target %q", invalid)
		}
	}
	plan, err := PreviewModelIdentifier(ctx, "typo", "corrected")
	if err != nil {
		t.Fatal(err)
	}
	if err := DB.Model(&Token{}).Where("id = 1").Updates(map[string]any{"model_limits": "other", "revision": 1}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1); !errors.Is(err, ErrModelIdentifierConflict) {
		t.Fatalf("stale policy plan: %v", err)
	}
	if err := DB.Create(&Task{ID: 30, Model: "typo", Status: "submitted"}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := PreviewModelIdentifier(ctx, "typo", "corrected"); err == nil || !strings.Contains(err.Error(), "unfinished") {
		t.Fatalf("active task accepted: %v", err)
	}
}
func TestModelIdentifierFailureRollsBackAllConfiguration(t *testing.T) {
	identifierFixture(t)
	ctx := context.Background()
	before, _ := ReadModelMetadataCatalog(ctx)
	options := groupConfigurationSnapshot(t)
	var token Token
	DB.First(&token, 1)
	plan, err := PreviewModelIdentifier(ctx, "typo", "corrected")
	if err != nil {
		t.Fatal(err)
	}
	if err := DB.Exec(`CREATE TRIGGER reject_identifier_audit BEFORE INSERT ON model_identifier_changes BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1); err == nil {
		t.Fatal("database failure ignored")
	}
	after, _ := ReadModelMetadataCatalog(ctx)
	if !reflect.DeepEqual(before, after) || options != groupConfigurationSnapshot(t) {
		t.Fatal("configuration partially migrated")
	}
	var stored Token
	DB.First(&stored, 1)
	if !reflect.DeepEqual(token, stored) {
		t.Fatal("policy partially migrated")
	}
	planAfter, err := PreviewModelIdentifier(ctx, "typo", "corrected")
	if err != nil || planAfter.Digest != plan.Digest {
		t.Fatalf("failed transaction changed plan: %+v %v", planAfter, err)
	}
}

func TestModelIdentifierPreservesArkHintsAndImplicitPrices(t *testing.T) {
	ch := identifierFixture(t)
	ctx := context.Background()
	ch.Type = 32
	ch.ModelCapabilities = map[string]string{"typo": "LLM"}
	if err := UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveOption(setting.OptionKeyModelRatio, `{}`, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveOption(setting.OptionKeyCompletionRatio, `{}`, 1); err != nil {
		t.Fatal(err)
	}
	plan, err := PreviewModelIdentifier(ctx, "typo", "corrected")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1); err != nil {
		t.Fatal(err)
	}
	var stored Channel
	DB.First(&stored, ch.ID)
	if stored.ModelCapabilities["corrected"] != "LLM" {
		t.Fatal("Ark capability hint was lost")
	}
	if setting.ModelRatioValue("corrected") != setting.FallbackModelRatio || setting.CompletionRatioValue("corrected") != setting.FallbackCompletionRatio {
		t.Fatal("implicit price changed")
	}
}
func TestModelIdentifierManagedInventoryRequiresRepublishAndKeepsUpstream(t *testing.T) {
	ch := identifierFixture(t)
	ctx := context.Background()
	snapshot := resourceFixture()
	snapshot.Instances[0].CanonicalModel = "typo"
	snapshot.Instances[0].UpstreamModel = "provider-immutable"
	catalog, err := SaveResourceSnapshot(ctx, 0, snapshot)
	if err != nil {
		t.Fatal(err)
	}
	name := "typo"
	if _, err := SaveResourcePlacement(ctx, catalog.Revision, "resource-1", ResourcePlacement{ModelID: &name, GroupIDs: []string{"default"}, Enabled: true}); err != nil {
		t.Fatal(err)
	}
	if err := DB.Create(&ResourceGatewayManagedChannel{ChannelID: ch.ID, SourceChannelID: "supplier", Active: true, Profile: ResourceGatewayAdvancedProfile}).Error; err != nil {
		t.Fatal(err)
	}
	if err := DB.Create(&ResourceGatewayRoute{ChannelID: ch.ID, Model: "typo", Group: "default", UpstreamModel: "provider-immutable", Protocols: `["OpenAI"]`, Capabilities: `["text"]`}).Error; err != nil {
		t.Fatal(err)
	}
	plan, err := PreviewModelIdentifier(ctx, "typo", "corrected")
	if err != nil || len(plan.RepublishChannels) != 1 || plan.Placements != 1 {
		t.Fatalf("managed impact: %+v %v", plan, err)
	}
	if _, err := CorrectModelIdentifier(ctx, "typo", "corrected", plan.Digest, 1); err != nil {
		t.Fatal(err)
	}
	stored, err := ReadResourceCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if stored.Snapshot.Instances[0].CanonicalModel != "corrected" || stored.Snapshot.Instances[0].UpstreamModel != "provider-immutable" || *stored.Placements["resource-1"].ModelID != "corrected" {
		t.Fatal("resource identity corrupted")
	}
	var owner ResourceGatewayManagedChannel
	DB.First(&owner)
	var routes, abilities int64
	DB.Model(&ResourceGatewayRoute{}).Count(&routes)
	DB.Model(&Ability{}).Where("channel_id = ?", ch.ID).Count(&abilities)
	if owner.Active || routes != 0 || abilities != 0 {
		t.Fatal("unreviewed managed route remained active")
	}
}
