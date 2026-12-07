package service

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"starhub/model"
)

func TestOfficialCatalogSnapshotsAndParsers(t *testing.T) {
	for _, record := range BundledOfficialModels() {
		if err := model.ValidateOfficialModelData(&record); err != nil {
			t.Fatal(record.ID, err)
		}
	}
	for _, provider := range []string{"zai", "deepseek", "kimi"} {
		body, err := os.ReadFile("testdata/metadata-" + provider + ".html")
		if err != nil {
			t.Fatal(err)
		}
		records, err := parseOfficialCatalog(provider, body, time.Now())
		if err != nil || len(records) == 0 {
			t.Fatalf("%s: %v", provider, err)
		}
		for _, record := range records {
			if record.Prices["input_per_m"] == "" || record.RetrievedAt == "" {
				t.Fatal("missing reference prices or source")
			}
		}
		if provider == "deepseek" && (len(records[0].Variants) != 2 || records[0].Variants[1].Prices["input_per_m"] != "0.15") {
			t.Fatal("lost off-peak prices")
		}
		if provider == "kimi" && (records[0].Prices["cache_write_5m_per_m"] != "3.00" || records[0].Prices["cache_write_1h_per_m"] != "6.00") {
			t.Fatal("lost cache TTL identity")
		}
		var changed []string
		switch provider {
		case "deepseek":
			changed = []string{strings.Replace(string(body), "deepseek-flash<sup>", "other-model<sup>", 1), strings.Replace(string(body), "06:00 - 10:00", "07:00 - 10:00", 1)}
		case "kimi":
			changed = []string{strings.Replace(string(body), "title:`Input`", "title:`Output`", 1), strings.Replace(string(body), "60%", "50%", 1)}
		}
		for _, document := range changed {
			if _, err := parseOfficialCatalog(provider, []byte(document), time.Now()); err == nil {
				t.Fatal("accepted changed model columns or price conditions", provider)
			}
		}
		if _, err := parseOfficialCatalog(provider, []byte("unavailable"), time.Now()); err == nil {
			t.Fatal("invented prices from missing data")
		}
	}
	if matchOfficialModel(BundledOfficialModels(), &model.ModelEnrichment{Model: "deepseek-v4.1-flash-1017"}).ID != "deepseek-flash" {
		t.Fatal("verified version alias did not match")
	}
	if matchOfficialModel(BundledOfficialModels(), &model.ModelEnrichment{Model: "prefix-glm-5.2"}) != nil {
		t.Fatal("model name prefix granted a false binding")
	}
	if matchOfficialModel(BundledOfficialModels(), &model.ModelEnrichment{Provider: "zai", OfficialModel: "glm-5.2", Region: "cn"}) != nil {
		t.Fatal("cross-region prices matched")
	}
}

func TestModelEnrichmentWorkerUsesCacheAndPreservesBilling(t *testing.T) {
	if err := model.InitDB(filepath.Join(t.TempDir(), "enrichment.db")); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = model.CloseDB() })
	ctx := context.Background()
	for _, provider := range []string{"zai", "deepseek", "kimi"} {
		var records []model.OfficialModelData
		for _, r := range BundledOfficialModels() {
			if r.Provider == provider {
				records = append(records, r)
			}
		}
		raw, _ := json.Marshal(records)
		if err := model.DB.Create(&model.OfficialCatalogCache{Provider: provider, Snapshot: string(raw), FetchedAt: time.Now().Unix()}).Error; err != nil {
			t.Fatal(err)
		}
	}
	ch := &model.Channel{Models: "glm-5.2,glm-5.3,kimi-k3,deepseek-v4.1-flash-1017,unknown-id", Group: "default", Status: 1}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	for _, record := range BundledOfficialModels() {
		name := record.ID
		if name == "deepseek-flash" {
			name = "deepseek-v4.1-flash-1017"
		}
		if err := model.ConfigureModelEnrichment(ctx, name, 1, record.Provider, record.ID, record.Region, record.Version, false); err != nil {
			t.Fatal(err)
		}
	}
	if err := RunModelEnrichmentOnce(ctx, time.Hour); err != nil {
		t.Fatal(err)
	}
	var entries []model.ModelMeta
	model.DB.Order("model").Find(&entries)
	for _, r := range entries {
		if r.Model == "unknown-id" {
			if r.ModelType != "" || r.OfficialInputPerM != nil {
				t.Fatal("unknown model invented")
			}
			continue
		}
		if r.ModelType != "text" || r.Tags != "" || r.OfficialReference == "" || r.OfficialInputPerM == nil {
			t.Fatalf("unfilled model: %+v", r)
		}
	}
	var options int64
	model.DB.Model(&model.Option{}).Count(&options)
	if options != 0 {
		t.Fatal("reference enrichment wrote billing options")
	}
	var saved model.Channel
	model.DB.First(&saved, ch.ID)
	if saved.Models != ch.Models || len(saved.ModelCapabilities) != 0 {
		t.Fatal("enrichment rewrote routing")
	}
}

func TestMetadataRefreshConfiguration(t *testing.T) {
	for _, raw := range []string{"garbage", "1s", "200h"} {
		t.Setenv("STARHUB_METADATA_REFRESH_INTERVAL", raw)
		if _, err := MetadataRefreshInterval(); err == nil {
			t.Fatal("invalid refresh configuration accepted")
		}
	}
	t.Setenv("STARHUB_METADATA_REFRESH_INTERVAL", "12h")
	if d, err := MetadataRefreshInterval(); err != nil || d != 12*time.Hour {
		t.Fatal(d, err)
	}
	for _, r := range BundledOfficialModels() {
		if r.ModelType == "image" || strings.Contains(r.ID, "unknown") {
			t.Fatal("input modality was treated as generation type")
		}
	}
}

func TestOfficialCatalogLiveSources(t *testing.T) {
	if os.Getenv("STARHUB_TEST_OFFICIAL_LIVE") != "1" {
		t.Skip("explicit live-source verification only")
	}
	for _, provider := range []string{"zai", "deepseek", "kimi"} {
		records, err := fetchOfficialCatalog(context.Background(), provider, nil)
		if err != nil {
			t.Fatal(provider, err)
		}
		for _, r := range records {
			if r.TypeError != "" || r.PriceError != "" {
				t.Fatalf("%s incomplete: type=%s price=%s", r.ID, r.TypeError, r.PriceError)
			}
			if err := model.ValidateOfficialModelData(&r); err != nil {
				t.Fatal(err)
			}
			t.Logf("verified %s: type=%s price_fields=%d", r.ID, r.ModelType, len(r.Prices))
		}
	}
}
