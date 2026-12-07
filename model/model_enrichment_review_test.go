package model

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"
	"time"
)

func TestModelEnrichmentRejectsOlderAndFailedNonNilSnapshots(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	if err := InsertChannel(&Channel{Models: "glm-5.2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	data := enrichmentData()
	data.Variants = []OfficialPriceVariant{{Name: "standard", Conditions: "Fixture condition", Prices: map[string]string{"input_per_m": "1.4"}}}
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	var before ModelEnrichment
	DB.First(&before, "model = ?", "glm-5.2")
	older := *data
	older.Prices = map[string]string{"input_per_m": "99"}
	older.RetrievedAt = time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	older.TypeRetrievedAt = older.RetrievedAt
	older.ModelType = "image"
	older.OutputModalities = []string{"image"}
	for _, failed := range []bool{false, true} {
		failure := ""
		if failed {
			older.PriceError = "fixture_unavailable"
			older.TypeError = "fixture_unavailable"
			failure = "official_source_incomplete"
		}
		if err := FinishModelEnrichment(ctx, claimEnrichment(t), &older, failure, failed, 0); err != nil {
			t.Fatal(err)
		}
		meta, _, _ := GetModelMeta("glm-5.2")
		var state ModelEnrichment
		DB.First(&state, "model = ?", meta.Model)
		var snapshot OfficialModelData
		json.Unmarshal([]byte(state.Snapshot), &snapshot)
		if *meta.OfficialInputPerM != 1.4 || meta.ModelType != "text" || state.FetchedAt != before.FetchedAt || state.TypeFetchedAt != before.TypeFetchedAt || !reflect.DeepEqual(snapshot.Variants, data.Variants) {
			t.Fatal("fallback regressed accepted metadata", state)
		}
	}
	newer := *data
	newer.TypeRetrievedAt = time.Now().UTC().Format(time.RFC3339)
	newer.ModelType = "audio"
	newer.OutputModalities = []string{"audio"}
	newer.PriceError = "fixture_unavailable"
	newer.Prices = nil
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), &newer, "official_source_incomplete", true, 0); err != nil {
		t.Fatal(err)
	}
	meta, _, _ := GetModelMeta("glm-5.2")
	var state ModelEnrichment
	DB.First(&state, "model = ?", meta.Model)
	if meta.ModelType != "audio" || *meta.OfficialInputPerM != 1.4 || state.FetchedAt != before.FetchedAt || state.TypeStatus != "complete" || state.PriceStatus != "stale" {
		t.Fatal("independent source refresh lost data", state)
	}
}

func TestModelEnrichmentDiscoveryPersistenceAndConflicts(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	ch := &Channel{Type: 1, Models: "custom", Group: "default", Status: 1, ModelObservations: map[string]ChannelModelObservation{"custom": {Name: "Observed name", InputModalities: []string{"text", "image", "unsafe", "image"}, OutputModalities: []string{"text"}, ContextWindow: 10000}, "unselected": {OutputModalities: []string{"image"}}}}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	var saved Channel
	DB.First(&saved, ch.ID)
	if len(saved.ModelObservations) != 1 || len(saved.ModelObservations["custom"].InputModalities) != 2 {
		t.Fatal("discovery evidence not sanitized")
	}
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), nil, "official_model_unmatched", false, time.Now().Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	meta, _, _ := GetModelMeta("custom")
	if meta.ModelType != "text" || meta.Tags != "" || meta.OfficialReference != "" {
		t.Fatal("unverified observations affected official or routing metadata")
	}
	ch.ModelObservations["custom"] = ChannelModelObservation{InputModalities: []string{"text"}, OutputModalities: []string{"image"}}
	if err := UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), nil, "official_model_unmatched", false, 0); err != nil {
		t.Fatal(err)
	}
	meta, _, _ = GetModelMeta("custom")
	if meta.ModelType != "image" {
		t.Fatal("updated observation was not requeued")
	}
	other := &Channel{Type: 1, Models: "custom", Group: "default", Status: 1, ModelObservations: map[string]ChannelModelObservation{"custom": {InputModalities: []string{"text"}, OutputModalities: []string{"text"}}}}
	if err := InsertChannel(other); err != nil {
		t.Fatal(err)
	}
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), nil, "official_model_unmatched", false, 0); err != nil {
		t.Fatal(err)
	}
	var state ModelEnrichment
	DB.First(&state, "model = ?", "custom")
	if state.TypeStatus != "stale" {
		t.Fatal("conflicting observations were certified")
	}
}

func TestModelEnrichmentHistoryAndManualDifferences(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	if err := InsertChannel(&Channel{Models: "glm-5.2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	data := enrichmentData()
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	meta, _, _ := GetModelMeta("glm-5.2")
	meta.OfficialInputPerM = nil
	if err := UpsertModelMeta(meta); err != nil {
		t.Fatal(err)
	}
	data.Prices["input_per_m"] = "7"
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	var state ModelEnrichment
	DB.First(&state, "model = ?", meta.Model)
	var differences []ModelEnrichmentConflict
	if json.Unmarshal([]byte(state.Conflicts), &differences) != nil || len(differences) != 1 || differences[0].Field != "input_per_m" || differences[0].Current != nil {
		t.Fatal("missing protected manual clear difference", state.Conflicts)
	}
	history, err := ReadModelEnrichmentHistory(ctx, meta.Model, 0)
	if err != nil || len(history) < 3 || history[0].Event != "source" {
		t.Fatal("missing transactional history", err, history)
	}
	older, err := ReadModelEnrichmentHistory(ctx, meta.Model, history[0].ID)
	if err != nil || len(older) != len(history)-1 {
		t.Fatal("history cursor broken", err)
	}
	if err := DeleteModelMeta(meta.Model); err != nil {
		t.Fatal(err)
	}
	if err := InsertChannel(&Channel{Models: meta.Model, Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	history, err = ReadModelEnrichmentHistory(ctx, meta.Model, 0)
	if err != nil || len(history) != 0 {
		t.Fatal("same-name recreation exposed previous generation history")
	}
	var count int64
	DB.Model(&ModelEnrichmentHistory{}).Count(&count)
	if count < 3 {
		t.Fatal("history was deleted")
	}
}

func TestModelEnrichmentIdentityRequiresVerifiedProviderAndRegion(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	data := enrichmentData()
	ch := &Channel{Type: 1, Models: data.ID, Group: "default", Status: 1, BaseURL: "https://relay.invalid"}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	for _, endpoint := range []string{"https://relay.invalid", "https://api.bigmodel.cn/api/paas/v4", "https://api.z.ai.evil.test/api/paas/v4"} {
		DB.Model(ch).UpdateColumn("base_url", endpoint)
		sources, err := ResolveOfficialModelSources(ctx, ch.Models, data, false)
		if err != nil || len(sources) != 0 {
			t.Fatal("unverified identity accepted", endpoint, err)
		}
	}
	DB.Model(ch).UpdateColumn("base_url", "https://api.z.ai/api/paas/v4")
	sources, err := ResolveOfficialModelSources(ctx, ch.Models, data, false)
	if err != nil || len(sources) != 1 || sources[0].ChannelID != ch.ID {
		t.Fatal("official endpoint not verified", err)
	}
	claim := claimEnrichment(t)
	data.IdentitySources = sources
	DB.Model(ch).UpdateColumn("base_url", "https://relay.invalid")
	if err := FinishModelEnrichment(ctx, claim, data, "", false, 0); err == nil {
		t.Fatal("identity changed during collection was accepted")
	}
	sources, err = ResolveOfficialModelSources(ctx, ch.Models, data, true)
	if err != nil || len(sources) != 1 || sources[0].Method != "administrator_binding" {
		t.Fatal("explicit binding not supported")
	}
	data.IdentitySources = nil
	snapshot := ResourceSnapshot{ID: "fixture-snapshot", Sequence: 1, Channels: []ResourceChannel{{ID: "source", Provider: "zai", Enabled: true}}, Instances: []ResourceInstance{{ID: "resource", ChannelID: "source", UpstreamModel: data.ID, CanonicalModel: "custom", Region: "global"}}}
	raw, _ := json.Marshal(snapshot)
	DB.Model(&ResourceCatalogRecord{}).Where("id = 1").UpdateColumn("snapshot", string(raw))
	DB.Create(&ResourceGatewayManagedChannel{ChannelID: ch.ID, SourceChannelID: "source", Active: true})
	refs, _ := json.Marshal([]ResourcePublicationSource{{ResourceID: "resource", SourceChannelID: "source", SnapshotID: snapshot.ID, Sequence: "1"}})
	DB.Create(&ResourceGatewayRoute{ChannelID: ch.ID, Model: "custom", Group: "default", UpstreamModel: data.ID, Sources: string(refs)})
	sources, err = ResolveOfficialModelSources(ctx, "custom", data, false)
	if err != nil || len(sources) != 1 || sources[0].ResourceID != "resource" {
		t.Fatal("resource mapping identity missing", sources, err)
	}
	snapshot.Instances[0].Region = "cn"
	raw, _ = json.Marshal(snapshot)
	DB.Model(&ResourceCatalogRecord{}).Where("id = 1").UpdateColumn("snapshot", string(raw))
	sources, err = ResolveOfficialModelSources(ctx, "custom", data, false)
	if err != nil || len(sources) != 0 {
		t.Fatal("resource region mismatch accepted")
	}
}
