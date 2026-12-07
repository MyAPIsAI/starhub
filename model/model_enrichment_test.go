package model

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func enrichmentData() *OfficialModelData {
	stamp := time.Now().UTC().Add(-time.Minute).Format(time.RFC3339)
	return &OfficialModelData{Provider: "zai", ID: "glm-5.2", Version: "glm-5.2", Region: "global", ModelType: "text", InputModalities: []string{"text"}, OutputModalities: []string{"text"}, TypeSourceURL: "https://docs.z.ai/guides/llm/glm-5.2", PriceSourceURL: "https://docs.z.ai/guides/overview/pricing", RetrievedAt: stamp, TypeRetrievedAt: stamp, ContentHash: strings.Repeat("a", 64), TypeContentHash: strings.Repeat("b", 64), ParserVersion: "fixture-v1", Currency: "USD", Unit: "per_million_tokens", Conditions: "Standard global API token prices", Prices: map[string]string{"input_per_m": "1.4", "output_per_m": "4.4", "cache_read_per_m": "0"}}
}

func claimEnrichment(t *testing.T) *ModelEnrichment {
	t.Helper()
	state, err := ClaimModelEnrichment(context.Background(), time.Now().Unix())
	if err != nil || state == nil {
		t.Fatalf("claim: %+v %v", state, err)
	}
	return state
}

func TestModelEnrichmentAtomicQueueLeaseAndManualOverrides(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	ch := &Channel{Models: "glm-5.2,glm-5.2", Group: "default", Status: 1}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	var count int64
	DB.Model(&ModelEnrichment{}).Count(&count)
	if count != 1 {
		t.Fatal("duplicate durable tasks")
	}
	first := claimEnrichment(t)
	if duplicate, err := ClaimModelEnrichment(ctx, time.Now().Unix()); err != nil || duplicate != nil {
		t.Fatal("live lease was claimed twice")
	}
	if err := DB.Model(&ModelEnrichment{}).Where("model = ?", first.Model).UpdateColumn("lease_until", 0).Error; err != nil {
		t.Fatal(err)
	}
	second := claimEnrichment(t)
	if first.LeaseToken == second.LeaseToken {
		t.Fatal("expired lease identity reused")
	}
	data := enrichmentData()
	if err := FinishModelEnrichment(ctx, first, data, "", false, time.Now().Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	meta, _, _ := GetModelMeta("glm-5.2")
	if meta.ModelType != "" {
		t.Fatal("expired worker applied data")
	}
	if err := FinishModelEnrichment(ctx, second, data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	meta, _, _ = GetModelMeta("glm-5.2")
	if meta.ModelType != "text" || meta.Tags != "" || !meta.AutoRegistered || meta.OfficialInputPerM == nil || *meta.OfficialInputPerM != 1.4 || meta.OfficialCacheReadPerM == nil || *meta.OfficialCacheReadPerM != 0 || meta.OfficialReference == "" {
		t.Fatalf("enrichment changed routing or lost exact zero: %+v", meta)
	}
	catalog, err := ReadModelMetadataCatalog(ctx)
	if err != nil || catalog.Models[0].Enrichment == nil || catalog.Models[0].Enrichment.PriceStatus != "complete" {
		t.Fatal("missing enrichment projection", err)
	}
	before := catalog.Revision
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	catalog, _ = ReadModelMetadataCatalog(ctx)
	if catalog.Revision != before {
		t.Fatal("identical snapshot advanced catalog revision")
	}
	meta.OfficialInputPerM = nil
	if err := UpsertModelMeta(meta); err != nil {
		t.Fatal(err)
	}
	data.Prices["input_per_m"] = "9"
	data.Prices["output_per_m"] = "5"
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	meta, _, _ = GetModelMeta("glm-5.2")
	if meta.OfficialInputPerM != nil || *meta.OfficialOutputPerM != 5 || meta.OfficialReference != "" {
		t.Fatal("manual clear was overwritten or reference certified mixed prices")
	}
	var state ModelEnrichment
	DB.First(&state, "model = ?", meta.Model)
	claim := claimEnrichment(t)
	if err := ConfigureModelEnrichment(ctx, meta.Model, state.Revision, state.Provider, state.OfficialModel, state.Region, state.Version, true); err != nil {
		t.Fatal(err)
	}
	if err := FinishModelEnrichment(ctx, claim, data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	if work, err := ClaimModelEnrichment(ctx, time.Now().Unix()); err != nil || work != nil {
		t.Fatal("locked metadata was scheduled")
	}
	if err := ConfigureModelEnrichment(ctx, meta.Model, state.Revision, state.Provider, state.OfficialModel, state.Region, state.Version, false); !errors.Is(err, ErrModelMetadataConflict) {
		t.Fatal("stale binding update accepted")
	}
}

func TestModelEnrichmentQueueRollbackAndDeletedModel(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	if err := DB.Exec(`CREATE TRIGGER reject_enrichment BEFORE INSERT ON model_enrichments BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if err := InsertChannel(&Channel{Models: "glm-5.2", Group: "default", Status: 1}); err == nil {
		t.Fatal("channel committed without its durable task")
	}
	for _, table := range []any{&Channel{}, &ModelMeta{}, &Ability{}, &ModelEnrichment{}} {
		var n int64
		DB.Model(table).Count(&n)
		if n != 0 {
			t.Fatal("partial channel state committed")
		}
	}
	DB.Exec("DROP TRIGGER reject_enrichment")
	if err := InsertChannel(&Channel{Models: "glm-5.2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	claim := claimEnrichment(t)
	if err := DeleteModelMeta("glm-5.2"); err != nil {
		t.Fatal(err)
	}
	if err := FinishModelEnrichment(ctx, claim, enrichmentData(), "", false, 0); err != nil {
		t.Fatal(err)
	}
	if _, found, err := GetModelMeta("glm-5.2"); err != nil || found {
		t.Fatal("worker resurrected a deleted model")
	}
}

func TestModelEnrichmentRejectsConfigurationFromDeletedGeneration(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	if err := InsertChannel(&Channel{Models: "glm-5.2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	before, err := ReadModelMetadataCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := DeleteModelMeta("glm-5.2"); err != nil {
		t.Fatal(err)
	}
	if err := UpsertModelMeta(&ModelMeta{Model: "glm-5.2"}); err != nil {
		t.Fatal(err)
	}
	if err := QueueExistingModelEnrichment(ctx); err != nil {
		t.Fatal(err)
	}
	if err := ConfigureModelEnrichment(ctx, "glm-5.2", 1, "zai", "glm-5.2", "global", "glm-5.2", true, before.Revision); !errors.Is(err, ErrModelMetadataConflict) {
		t.Fatal("configuration from the deleted generation was accepted", err)
	}
	after, err := ReadModelMetadataCatalog(ctx)
	if err != nil || after.Models[0].Enrichment.Locked || after.Models[0].Enrichment.Revision != 1 {
		t.Fatal("recreated task was changed", err)
	}
}

func TestModelEnrichmentRejectsBadSourcesAndKeepsOldValues(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	if err := InsertChannel(&Channel{Models: "glm-5.2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	data := enrichmentData()
	claim := claimEnrichment(t)
	for _, bad := range []string{"http://docs.z.ai/pricing", "https://docs.z.ai.evil.test/pricing", "https://user@docs.z.ai/pricing"} {
		copy := *data
		copy.PriceSourceURL = bad
		if err := FinishModelEnrichment(ctx, claim, &copy, "", false, 0); err == nil {
			t.Fatal("untrusted source accepted")
		}
	}
	if err := FinishModelEnrichment(ctx, claim, data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	var before ModelEnrichment
	DB.First(&before, "model = ?", claim.Model)
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), nil, "official_source_unavailable", true, 0); err != nil {
		t.Fatal(err)
	}
	var after ModelEnrichment
	DB.First(&after, "model = ?", claim.Model)
	meta, _, _ := GetModelMeta(claim.Model)
	if *meta.OfficialInputPerM != 1.4 || after.FetchedAt != before.FetchedAt || after.Snapshot != before.Snapshot {
		t.Fatal("failed fetch cleared or re-dated last good source")
	}
}

func TestModelEnrichmentPreservesEqualManualImportAndIndependentType(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	if err := InsertChannel(&Channel{Models: "glm-5.2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	data := enrichmentData()
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	catalog, _ := ReadModelMetadataCatalog(ctx)
	input := OfficialImport{SourceURL: "https://docs.z.ai/guides/overview/pricing", Currency: "USD", Unit: "per_million_tokens", Conditions: "Manually reviewed global list price", RetrievedAt: data.RetrievedAt, Models: []OfficialImportRow{{Model: "glm-5.2", Prices: map[string]string{"input_per_m": "1.4"}}}}
	if _, err := ImportOfficialReferences(ctx, input, &catalog.Revision); err != nil {
		t.Fatal(err)
	}
	data.Prices["input_per_m"] = "9"
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	meta, _, _ := GetModelMeta("glm-5.2")
	if *meta.OfficialInputPerM != 1.4 {
		t.Fatal("equal-valued manual import lost ownership")
	}
	if err := ConfigureModelEnrichment(ctx, meta.Model, 1, "zai", "glm-5.2", "global", "glm-5.2", false); err != nil {
		t.Fatal(err)
	}
	data.Prices = nil
	data.PriceError = "official_price_unavailable"
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), data, "official_source_incomplete", true, 0); err != nil {
		t.Fatal(err)
	}
	var state ModelEnrichment
	DB.First(&state, "model = ?", meta.Model)
	if state.TypeStatus != "complete" || state.PriceStatus != "stale" {
		t.Fatalf("type enrichment was blocked by pricing failure: %+v", state)
	}
}

func TestModelEnrichmentUsesChannelDeclarationsWithoutGrantingCapabilities(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	ch := &Channel{Type: 32, Models: "custom-visual", Group: "default", Status: 1, ModelCapabilities: map[string]string{"custom-visual": "VLM"}}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	if err := FinishModelEnrichment(ctx, claimEnrichment(t), nil, "official_model_unmatched", false, 0); err != nil {
		t.Fatal(err)
	}
	meta, _, _ := GetModelMeta("custom-visual")
	var state ModelEnrichment
	DB.First(&state, "model = ?", meta.Model)
	if meta.ModelType != "text" || meta.Tags != "" || meta.OfficialInputPerM != nil || state.TypeStatus != "observed" || state.PriceStatus != "unmatched" {
		t.Fatal("channel declaration was treated as official metadata or generation capability")
	}
}
