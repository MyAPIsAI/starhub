package router

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"starhub/model"
)

func TestNativeGeminiCatalogHonorsAuthorizationPaginationAndReadOnlyQuota(t *testing.T) {
	f := newPlaygroundFixture(t)
	for _, ch := range []*model.Channel{
		{Name: "Gemini catalog", Type: 25, Status: 1, Models: "gemini-a,gemini-b,region-hidden,key-hidden", Group: "default", Key: "local-only"},
		{Name: "OpenAI catalog", Type: 1, Status: 1, Models: "openai-only", Group: "default", Key: "local-only"},
		{Name: "Private catalog", Type: 25, Status: 1, Models: "private-model", Group: "private", Key: "local-only"},
		{Name: "Disabled catalog", Type: 25, Status: 2, Models: "disabled-model", Group: "default", Key: "local-only"},
	} {
		if err := model.InsertChannel(ch); err != nil {
			t.Fatal(err)
		}
	}
	if err := model.DB.Model(&model.Token{}).Where("id = ?", f.token.ID).Updates(map[string]any{"model_limits": "gemini-a,gemini-b,region-hidden,openai-only", "remain_quota": 0}).Error; err != nil {
		t.Fatal(err)
	}
	t.Setenv("STARHUB_REGION_PROFILE", "native-catalog")
	if err := model.SaveRegionProfile(&model.RegionProfile{ID: "native-catalog", Name: "Fixture", Enabled: true, AllowedModels: "gemini-a,gemini-b,key-hidden,openai-only,private-model,disabled-model"}, -1); err != nil {
		t.Fatal(err)
	}
	call := func(path, key string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("x-goog-api-key", key)
		w := httptest.NewRecorder()
		f.handler.ServeHTTP(w, r)
		return w
	}
	for _, key := range []string{"", "invalid"} {
		w := call("/v1beta/models", key)
		var native struct {
			Error struct {
				Code   int    `json:"code"`
				Status string `json:"status"`
			} `json:"error"`
		}
		if json.Unmarshal(w.Body.Bytes(), &native) != nil || w.Code != 401 || native.Error.Code != 401 || native.Error.Status != "UNAUTHENTICATED" {
			t.Fatalf("native authentication envelope: %d %s", w.Code, w.Body)
		}
	}
	type response struct {
		Models []struct {
			Name    string   `json:"name"`
			Methods []string `json:"supportedGenerationMethods"`
		} `json:"models"`
		Next string `json:"nextPageToken"`
	}
	w := call("/v1beta/models?pageSize=1", f.token.PlaintextKey())
	var first response
	if json.Unmarshal(w.Body.Bytes(), &first) != nil || w.Code != 200 || len(first.Models) != 1 || first.Models[0].Name != "models/gemini-a" || first.Next == "" || len(first.Models[0].Methods) != 2 {
		t.Fatalf("first page: %d %s", w.Code, w.Body)
	}
	if !strings.Contains(w.Header().Get("Cache-Control"), "no-store") || !strings.Contains(strings.Join(w.Header().Values("Vary"), ","), "X-Goog-Api-Key") {
		t.Fatal("missing private catalog cache contract")
	}
	w = call("/v1beta/models?pageSize=1&pageToken="+url.QueryEscape(first.Next), f.token.PlaintextKey())
	var second response
	if json.Unmarshal(w.Body.Bytes(), &second) != nil || w.Code != 200 || len(second.Models) != 1 || second.Models[0].Name != "models/gemini-b" || second.Next == "" {
		t.Fatalf("second page: %d %s", w.Code, w.Body)
	}
	// The OpenAI channel's model is reachable through the native Gemini
	// endpoint via the IR conversion, so the catalog lists it too (the
	// token and region profile both allow it).
	w = call("/v1beta/models?pageSize=1&pageToken="+url.QueryEscape(second.Next), f.token.PlaintextKey())
	var third response
	if json.Unmarshal(w.Body.Bytes(), &third) != nil || w.Code != 200 || len(third.Models) != 1 || third.Models[0].Name != "models/openai-only" || third.Next != "" {
		t.Fatalf("third page: %d %s", w.Code, w.Body)
	}
	w = call("/v1beta/models?pageSize=2000", f.token.PlaintextKey())
	var full response
	if json.Unmarshal(w.Body.Bytes(), &full) != nil || len(full.Models) != 3 {
		t.Fatalf("catalog exposed unauthorized models: %s", w.Body)
	}
	for _, path := range []string{"/v1beta/models?pageSize=-1", "/v1beta/models?pageSize=1&pageSize=2", "/v1beta/models?pageToken=invalid", "/v1beta/models?pageSize=2&pageToken=" + url.QueryEscape(first.Next)} {
		if w := call(path, f.token.PlaintextKey()); w.Code != 400 {
			t.Fatalf("invalid page accepted: %s %d", path, w.Code)
		}
	}
	for _, name := range []string{"region-hidden", "key-hidden", "private-model", "disabled-model", "missing"} {
		if w := call("/v1beta/models/"+name, f.token.PlaintextKey()); w.Code != 404 {
			t.Fatalf("private model detail leaked: %s %s", name, w.Body)
		}
	}
	if w := call("/v1beta/models/gemini-a", f.token.PlaintextKey()); w.Code != 200 {
		t.Fatalf("native get unavailable: %s", w.Body)
	}
	if w := call("/v1beta/models/openai-only", f.token.PlaintextKey()); w.Code != 200 {
		t.Fatalf("convertible model detail unavailable: %s", w.Body)
	}
	if f.hits.Load() != 0 {
		t.Fatal("listing called a billable upstream")
	}
	var count int64
	if err := model.DB.Model(&model.Log{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("listing created usage records: %d %v", count, err)
	}
	if err := model.DB.Model(&model.Token{}).Where("id = ?", f.token.ID).Updates(map[string]any{"status": 2}).Error; err != nil {
		t.Fatal(err)
	}
	if w := call("/v1beta/models", f.token.PlaintextKey()); w.Code != http.StatusUnauthorized {
		t.Fatalf("disabled key accepted: %d", w.Code)
	}
}
