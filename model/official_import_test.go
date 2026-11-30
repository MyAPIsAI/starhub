package model

import (
	"context"
	"errors"
	"reflect"
	"testing"
)

func officialImportFixture() OfficialImport {
	return OfficialImport{SourceURL: "https://provider.example/pricing", Currency: "USD", Unit: "per_million_tokens", Conditions: "Standard text, no batch", RetrievedAt: "2026-01-01T00:00:00Z", Models: []OfficialImportRow{{Model: "ref-a", Prices: map[string]string{"input_per_m": "2.000000001", "output_per_m": "6", "cache_write_5m_per_m": "2.5", "cache_write_1h_per_m": "4"}, Limits: map[string]int64{"context_length": 131072, "max_input": 131072, "max_output": 8192}}, {Model: "ref-b", Prices: map[string]string{"input_per_m": "0"}}}}
}
func TestOfficialImportPreviewAtomicApplyAndProvenance(t *testing.T) {
	groupConfigurationDB(t)
	ctx := context.Background()
	for _, name := range []string{"ref-a", "ref-b"} {
		if err := UpsertModelMeta(&ModelMeta{Model: name, Tags: "vision", Description: "keep"}); err != nil {
			t.Fatal(err)
		}
	}
	options := groupConfigurationSnapshot(t)
	input := officialImportFixture()
	preview, err := ImportOfficialReferences(ctx, input, nil)
	if err != nil {
		t.Fatal(err)
	}
	old, _, _ := GetModelMeta("ref-a")
	if old.OfficialInputPerM != nil {
		t.Fatal("preview mutated catalog")
	}
	if len(preview.Changes) != 2 || preview.Changes[0].After.OfficialCacheWrite1hPerM == nil {
		t.Fatal("incomplete preview")
	}
	result, err := ImportOfficialReferences(ctx, input, &preview.Revision)
	if err != nil || result.Revision != preview.Revision+1 {
		t.Fatalf("apply: %+v %v", result, err)
	}
	stored, _, _ := GetModelMeta("ref-a")
	if stored.OfficialReference == "" || *stored.OfficialInputPerM != 2.000000001 || stored.Tags != "vision" || stored.MaxInput != 131072 {
		t.Fatalf("lost fields: %+v", stored)
	}
	if !reflect.DeepEqual(options, groupConfigurationSnapshot(t)) {
		t.Fatal("reference import modified billing options")
	}
	if _, err := ImportOfficialReferences(ctx, input, &preview.Revision); !errors.Is(err, ErrModelMetadataConflict) {
		t.Fatalf("stale import accepted: %v", err)
	}
	stored.Description = "changed"
	if err := UpsertModelMeta(stored); err != nil {
		t.Fatal(err)
	}
	stored, _, _ = GetModelMeta("ref-a")
	if stored.OfficialReference == "" {
		t.Fatal("unrelated edit cleared provenance")
	}
	changed := 3.0
	stored.OfficialInputPerM = &changed
	if err := UpsertModelMeta(stored); err != nil {
		t.Fatal(err)
	}
	stored, _, _ = GetModelMeta("ref-a")
	if stored.OfficialReference != "" {
		t.Fatal("manual price edit kept stale provenance")
	}
}
func TestOfficialImportRejectsInvalidAndRollsBackBatch(t *testing.T) {
	groupConfigurationDB(t)
	ctx := context.Background()
	for _, name := range []string{"ref-a", "ref-b"} {
		if err := UpsertModelMeta(&ModelMeta{Model: name}); err != nil {
			t.Fatal(err)
		}
	}
	for _, mutate := range []func(*OfficialImport){func(i *OfficialImport) { i.Currency = "CNY" }, func(i *OfficialImport) { i.Unit = "per_token" }, func(i *OfficialImport) { i.SourceURL = "javascript:alert(1)" }, func(i *OfficialImport) { i.Conditions = "" }, func(i *OfficialImport) { i.Models[0].Prices["input_per_m"] = "1e-3" }, func(i *OfficialImport) { i.Models[1].Model = "missing" }, func(i *OfficialImport) { i.Models[0].Limits["max_input"] = 999999 }, func(i *OfficialImport) { i.Models[1].Model = "ref-a" }} {
		input := officialImportFixture()
		mutate(&input)
		catalog, _ := ReadModelMetadataCatalog(ctx)
		if _, err := ImportOfficialReferences(ctx, input, &catalog.Revision); err == nil {
			t.Fatal("invalid snapshot accepted")
		}
		after, _ := ReadModelMetadataCatalog(ctx)
		if !reflect.DeepEqual(catalog, after) {
			t.Fatal("invalid batch partially applied")
		}
	}
	if err := DB.Exec(`CREATE TRIGGER reject_reference_update BEFORE UPDATE ON model_metas WHEN NEW.model = 'ref-b' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	before, _ := ReadModelMetadataCatalog(ctx)
	if _, err := ImportOfficialReferences(ctx, officialImportFixture(), &before.Revision); err == nil {
		t.Fatal("database failure ignored")
	}
	after, _ := ReadModelMetadataCatalog(ctx)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("database failure left partial import")
	}
}
