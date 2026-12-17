package router

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"starhub/common"
	"starhub/model"
	"starhub/setting"
)

func TestOpenAIModelsHonorsTokenAndCatalogScopes(t *testing.T) {
	f := newPlaygroundFixture(t)
	if err := setting.UpdateRatio(setting.OptionKeyGroupRatio, `{"default":1,"backup":1,"private":1}`); err != nil {
		t.Fatal(err)
	}
	for _, ch := range []*model.Channel{
		{Name: "shared", Models: "glm-5.2,glm-5.3,kimi-k3,region-hidden", Group: "default", Status: 1},
		{Name: "backup", Models: "backup-model,glm-5.3", Group: "backup", Status: 1},
		{Name: "private", Models: "private-model", Group: "private", Status: 1},
		{Name: "disabled", Models: "disabled-model", Group: "default", Status: 2},
	} {
		if err := model.InsertChannel(ch); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("STARHUB_REGION_PROFILE", "openai-catalog")
	if err := model.SaveRegionProfile(&model.RegionProfile{
		ID: "openai-catalog", Name: "Catalog fixture", Enabled: true,
		AllowedModels: "glm-5.2,glm-5.3,kimi-k3,backup-model,private-model,disabled-model",
	}, -1); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, group, autoGroups, limits string
		want                            []string
	}{
		{"single model in shared group", "default", "", "glm-5.3", []string{"glm-5.3"}},
		{"legacy empty grants deny all", "default", "", "", []string{}},
		{"trimmed exact whitelist", "default", "", " glm-5.3, glm-5.3 ", []string{"glm-5.3"}},
		{"nonempty blank whitelist denies all", "default", "", " , ", []string{}},
		{"whitelist cannot grant catalog scope", "default", "", "region-hidden,backup-model,private-model,disabled-model,missing", []string{}},
		{"auto groups preserve whitelist", common.AutoGroup, "default,backup", "glm-5.3,backup-model,private-model", []string{"backup-model", "glm-5.3"}},
		{"auto groups merge without duplicates", common.AutoGroup, "default,backup", "glm-5.2,glm-5.3,kimi-k3,backup-model", []string{"backup-model", "glm-5.2", "glm-5.3", "kimi-k3"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := model.DB.Model(&model.Token{}).Where("id = ?", f.token.ID).Updates(map[string]any{
				"group": tc.group, "auto_groups": tc.autoGroups, "model_limits": tc.limits,
			}).Error; err != nil {
				t.Fatal(err)
			}
			r := httptest.NewRequest(http.MethodGet, "/v1/models", nil)
			r.Header.Set("Authorization", "Bearer "+f.token.PlaintextKey())
			w := httptest.NewRecorder()
			f.handler.ServeHTTP(w, r)
			var result struct {
				Object string `json:"object"`
				Data   []struct {
					ID string `json:"id"`
				} `json:"data"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 || result.Object != "list" || result.Data == nil {
				t.Fatalf("catalog response: %d %s (%v)", w.Code, w.Body, err)
			}
			got := make([]string, 0, len(result.Data))
			for _, item := range result.Data {
				got = append(got, item.ID)
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("models = %v, want %v", got, tc.want)
			}
		})
	}
	if err := model.DB.Model(&model.Token{}).Where("id = ?", f.token.ID).Updates(map[string]any{
		"group": "default", "auto_groups": "", "model_limits": "glm-5.3",
	}).Error; err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"glm-5.2","messages":[{"role":"user","content":"test"}]}`))
	r.Header.Set("Authorization", "Bearer "+f.token.PlaintextKey())
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	f.handler.ServeHTTP(w, r)
	if w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), "model_not_allowed") {
		t.Fatalf("unauthorized call: %d %s", w.Code, w.Body)
	}
	if f.hits.Load() != 0 {
		t.Fatal("catalog or denied call reached a billable upstream")
	}
}
