package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"starhub/model"
)

func TestOfficialCatalogSemanticPriceRowsAndParsedModalities(t *testing.T) {
	body, err := os.ReadFile("testdata/metadata-deepseek.html")
	if err != nil {
		t.Fatal(err)
	}
	rows := tableRowRE.FindAllString(string(body), -1)
	for i, row := range rows {
		if strings.Contains(row, "CACHE MISS") {
			rows[i], rows[i+2] = rows[i+2], rows[i]
			rows[i+1], rows[i+3] = rows[i+3], rows[i+1]
			break
		}
	}
	permuted := strings.Join(rows, "") + "Peak hours are 01:00 - 04:00 and 06:00 - 10:00 UTC, Monday through Friday, excluding Chinese public holidays"
	records, err := parseOfficialCatalog("deepseek", []byte(permuted), time.Now())
	if err != nil || records[0].Prices["input_per_m"] != "0.3" || records[0].Prices["output_per_m"] != "1.2" {
		t.Fatal("price meaning changed with row order", records, err)
	}
	duplicate := strings.Replace(string(body), "1M OUTPUT TOKENS", "1M INPUT TOKENS<br>(CACHE MISS)", 1)
	if _, err := parseOfficialCatalog("deepseek", []byte(duplicate), time.Now()); err == nil {
		t.Fatal("duplicate price identities accepted")
	}
	for _, output := range []string{"text", "image", "audio", "video"} {
		data := model.OfficialModelData{Provider: "deepseek", ID: "deepseek-flash", ModelType: "text"}
		source := `<pre>{"data":[{"id":"other","input_modalities":["text"],"output_modalities":["text"]},{"id":"deepseek-flash","input_modalities":["text","image"],"output_modalities":["` + output + `"]}]}</pre>`
		if err := refreshOfficialType(&data, []byte(source), time.Now()); err != nil || data.ModelType != output || len(data.InputModalities) != 2 {
			t.Fatal("target model modalities not parsed", data, err)
		}
	}
	data := model.OfficialModelData{Provider: "deepseek", ID: "deepseek-flash", TypeRetrievedAt: "unchanged", TypeContentHash: "unchanged"}
	for _, source := range []string{`deepseek-flash input_modalities output_modalities`, `<pre>{"data":[{"id":"other","input_modalities":["text"],"output_modalities":["text"]}]}</pre>`, `<pre>{"data":[{"id":"deepseek-flash","input_modalities":["text"],"output_modalities":["text","image"]}]}</pre>`} {
		if err := refreshOfficialType(&data, []byte(source), time.Now()); err == nil || data.TypeRetrievedAt != "unchanged" {
			t.Fatal("missing or ambiguous modalities refreshed evidence")
		}
	}
	zai := model.OfficialModelData{Provider: "zai", ID: "glm-5.2"}
	if err := refreshOfficialType(&zai, []byte(`<h1>glm-5.2</h1><h2>Input Modalities</h2><div><span>Text, Image</span></div><h2>Output Modalities</h2><div><span>Audio</span></div>`), time.Now()); err != nil || zai.ModelType != "audio" {
		t.Fatal("modality card values were ignored", err, zai)
	}
}

type metadataFailingTransport struct{}

func (metadataFailingTransport) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, fmt.Errorf("fixture network unavailable")
}

func TestModelEnrichmentWorkerFailureWithBundledFallback(t *testing.T) {
	if err := model.InitDB(filepath.Join(t.TempDir(), "fallback.db")); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = model.CloseDB() })
	original := http.DefaultTransport
	http.DefaultTransport = metadataFailingTransport{}
	t.Cleanup(func() { http.DefaultTransport = original })
	ctx := context.Background()
	if err := model.InsertChannel(&model.Channel{Models: "glm-5.2", BaseURL: "https://api.z.ai/api/paas/v4", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	claim, err := model.ClaimModelEnrichment(ctx, time.Now().Unix())
	if err != nil || claim == nil {
		t.Fatal(err)
	}
	data := BundledOfficialModels()[0]
	data.RetrievedAt, data.TypeRetrievedAt = time.Now().Add(-time.Second).UTC().Format(time.RFC3339), time.Now().Add(-time.Second).UTC().Format(time.RFC3339)
	data.Prices = map[string]string{"input_per_m": "8", "output_per_m": "9"}
	if err := model.FinishModelEnrichment(ctx, claim, &data, "", false, 0); err != nil {
		t.Fatal(err)
	}
	var before model.ModelEnrichment
	model.DB.First(&before, "model = ?", data.ID)
	if err := RunModelEnrichmentOnce(ctx, time.Hour); err != nil {
		t.Fatal(err)
	}
	meta, _, _ := model.GetModelMeta(data.ID)
	var after model.ModelEnrichment
	model.DB.First(&after, "model = ?", data.ID)
	var source model.OfficialModelData
	json.Unmarshal([]byte(after.Snapshot), &source)
	if *meta.OfficialInputPerM != 8 || *meta.OfficialOutputPerM != 9 || after.FetchedAt != before.FetchedAt || after.TypeFetchedAt != before.TypeFetchedAt || source.Prices["input_per_m"] != "8" || after.PriceStatus != "stale" {
		t.Fatal("non-nil fallback overwrote newer successful metadata", after)
	}
}

func TestOfficialCatalogRetainsFreshTypeWithExpiredPrice(t *testing.T) {
	if err := model.InitDB(filepath.Join(t.TempDir(), "partial-cache.db")); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = model.CloseDB() })
	original := http.DefaultTransport
	http.DefaultTransport = metadataFailingTransport{}
	t.Cleanup(func() { http.DefaultTransport = original })
	data := BundledOfficialModels()[0]
	data.RetrievedAt = time.Now().Add(-31 * 24 * time.Hour).UTC().Format(time.RFC3339)
	data.TypeRetrievedAt = time.Now().UTC().Format(time.RFC3339)
	raw, _ := json.Marshal([]model.OfficialModelData{data})
	if err := model.DB.Create(&model.OfficialCatalogCache{Provider: "zai", Snapshot: string(raw), FetchedAt: time.Now().Unix(), NextFetchAt: time.Now().Add(time.Hour).Unix(), LastError: "official_source_incomplete"}).Error; err != nil {
		t.Fatal(err)
	}
	records, failure := cachedOfficialCatalog(context.Background(), "zai", time.Hour)
	if len(records) != 1 || records[0].TypeRetrievedAt != data.TypeRetrievedAt || records[0].ModelType != "text" || len(records[0].Prices) != 0 || failure != "official_source_incomplete" {
		t.Fatal("price expiry discarded fresh type evidence", records, failure)
	}
}

type metadataTransportFunc func(*http.Request) (*http.Response, error)

func (f metadataTransportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestOfficialCatalogVersionChangeCannotRefreshPinnedType(t *testing.T) {
	body, err := os.ReadFile("testdata/metadata-deepseek.html")
	if err != nil {
		t.Fatal(err)
	}
	changed := strings.Replace(string(body), "DeepSeek-V4.1-Flash-1017", "DeepSeek-V5-Next", 1)
	original := http.DefaultTransport
	requests := 0
	http.DefaultTransport = metadataTransportFunc(func(r *http.Request) (*http.Response, error) {
		requests++
		if !strings.Contains(r.URL.Path, "pricing") {
			t.Fatal("current alias type was fetched for a different pinned version")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(changed)), Header: http.Header{}}, nil
	})
	t.Cleanup(func() { http.DefaultTransport = original })
	records, err := fetchOfficialCatalog(context.Background(), "deepseek", nil)
	if err != nil || requests != 1 || len(records) != 1 || records[0].TypeError != "official_model_version_changed" || records[0].PriceError == "" || records[0].ModelType != "" || len(records[0].Prices) != 0 || records[0].Version != "DeepSeek-V4.1-Flash-1017" {
		t.Fatal("version change certified new alias metadata as the pinned model", records, err)
	}
}
