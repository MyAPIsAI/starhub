package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/setting"
)

func TestPlazaBrowseGroupsPreserveAccountAndPriceMatrix(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	owner := newUser(t, "plaza-browser", common.RoleUser, 0)
	if err := setting.UpdateRatio(setting.OptionKeyGroupRatio, `{"default":1,"premium":2,"private":3,"disabled":1,"deleted":1}`); err != nil {
		t.Fatal(err)
	}
	if err := setting.UpdateRatio(setting.OptionKeyModelRatio, `{"browse-model":2}`); err != nil {
		t.Fatal(err)
	}
	if err := setting.UpdateGroupGroupRatio(`{"default":{"premium":0.25}}`); err != nil {
		t.Fatal(err)
	}
	for _, group := range []model.ServiceGroupConfig{{GroupID: "premium", Name: "Premium", Enabled: true, Visibility: "common"}, {GroupID: "private", Name: "Private", Enabled: true, Visibility: "custom", AccountIDs: "99999"}, {GroupID: "disabled", Name: "Disabled", Enabled: true, Visibility: "common"}, {GroupID: "deleted", Name: "Deleted", Enabled: true, Visibility: "common"}} {
		entry := group
		if err := model.UpsertServiceGroup(&entry); err != nil {
			t.Fatal(err)
		}
	}
	if err := model.DB.Model(&model.ServiceGroupConfig{}).Where("group_id = ?", "disabled").UpdateColumn("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DeleteServiceGroup("deleted"); err != nil {
		t.Fatal(err)
	}
	if err := model.InsertChannel(&model.Channel{Name: "Browse fixture", Type: 1, Models: "browse-model", Group: "default,premium,private", Status: 1}); err != nil {
		t.Fatal(err)
	}
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: "browse-model", ModelType: "text", Tags: "text"}); err != nil {
		t.Fatal(err)
	}
	token := middleware.Sessions.Create(owner.ID, time.Hour)
	t.Cleanup(func() { middleware.Sessions.Remove(token) })
	invoke := func(handler http.HandlerFunc, target string, anonymous bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", target, nil)
		if !anonymous {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if handlerName := strings.Contains(target, "/models/browse-model"); handlerName {
			r.SetPathValue("id", "browse-model")
		}
		w := httptest.NewRecorder()
		handler(w, r)
		return w
	}
	type page struct {
		Group string     `json:"group"`
		Items []plazaRow `json:"items"`
	}
	rr := invoke(PlazaListModels, "/api/plaza/models?group=premium", false)
	var got page
	decodeData(t, rr, &got)
	if got.Group != "premium" || len(got.Items) != 1 || got.Items[0].Pricing.InputPerM == nil || *got.Items[0].Pricing.InputPerM != 1 {
		t.Fatalf("selected-group matrix quote lost: %s", rr.Body.String())
	}
	account, err := model.GetUserByID(owner.ID)
	if err != nil || account.Group != owner.Group {
		t.Fatalf("browsing changed account: %+v %v", account, err)
	}
	type facets struct {
		Group  string             `json:"group"`
		Groups []plazaBrowseGroup `json:"groups"`
	}
	var available facets
	rr = invoke(PlazaFilters, "/api/plaza/filters?group=premium", false)
	decodeData(t, rr, &available)
	if available.Group != "premium" || !reflect.DeepEqual(available.Groups, []plazaBrowseGroup{{ID: "default", Name: "default"}, {ID: "premium", Name: "Premium"}}) || strings.Contains(rr.Body.String(), "account_ids") {
		t.Fatalf("group options leaked or changed scope: %s", rr.Body.String())
	}
	for _, handler := range []http.HandlerFunc{PlazaListModels, PlazaFilters, PlazaGetModel} {
		for _, group := range []string{"private", "disabled", "deleted", "unconfigured"} {
			target := "/api/plaza/models/browse-model?group=" + group
			rr = invoke(handler, target, false)
			if rr.Code != 403 {
				t.Errorf("restricted group %q accepted: %d %s", group, rr.Code, rr.Body.String())
			}
		}
	}
	rr = invoke(PlazaGetModel, "/api/plaza/models/browse-model?group=premium", false)
	var detail struct {
		Group string   `json:"group"`
		Model plazaRow `json:"model"`
	}
	decodeData(t, rr, &detail)
	if detail.Group != "premium" || detail.Model.Pricing.InputPerM == nil || *detail.Model.Pricing.InputPerM != 1 {
		t.Fatalf("detail used another quote: %s", rr.Body.String())
	}
	rr = invoke(PlazaFilters, "/api/plaza/filters?group=private", true)
	if rr.Code != 403 {
		t.Fatalf("anonymous custom group leaked: %d", rr.Code)
	}
}

func TestPlazaBrowseFiltersUsePublishedModalitiesBeforePagination(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	for _, name := range []string{"a-unknown", "b-text", "vendor/ns,variant"} {
		meta := model.ModelMeta{Model: name}
		if name != "a-unknown" {
			meta.ModelType = "text"
			meta.Tags = "reasoning"
		}
		if err := model.UpsertModelMeta(&meta); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now().UTC().Format(time.RFC3339)
	official := model.OfficialModelData{Provider: "deepseek", ID: "official-text", Region: "global", ModelType: "text", InputModalities: []string{"text", "image"}, OutputModalities: []string{"text"}, TypeSourceURL: "https://api-docs.deepseek.com/guide", PriceSourceURL: "https://api-docs.deepseek.com/pricing", RetrievedAt: now, TypeRetrievedAt: now, TypeContentHash: strings.Repeat("a", 64), ContentHash: strings.Repeat("b", 64), ParserVersion: "fixture", Currency: "USD", Unit: "per_million_tokens", Conditions: "Fixture published capabilities", Prices: map[string]string{}}
	raw, _ := json.Marshal(official)
	enrichment := model.ModelEnrichment{Model: "b-text", Provider: "deepseek", OfficialModel: "official-text", TypeStatus: "complete", Snapshot: string(raw), Revision: 1}
	if err := model.DB.Save(&enrichment).Error; err != nil {
		t.Fatal(err)
	}
	read := func(query string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "/api/plaza/models?sort=name_asc&"+query, nil)
		w := httptest.NewRecorder()
		PlazaListModels(w, r)
		return w
	}
	type page struct {
		Total  int        `json:"total"`
		Items  []plazaRow `json:"items"`
		Browse bool       `json:"browse_controls_v1"`
	}
	var result page
	decodeData(t, read("call_types=text&input_modalities=image&output_modalities=text&page_size=1"), &result)
	if result.Total != 1 || len(result.Items) != 1 || result.Items[0].ID != "b-text" || !reflect.DeepEqual(result.Items[0].InputModalities, []string{"text", "image"}) || !result.Browse {
		t.Fatalf("metadata filters were paginated first: %+v", result)
	}
	for _, tc := range []struct {
		query string
		want  int
	}{{"ids=%5B%5D", 0}, {"ids=" + url.QueryEscape(`["vendor/ns,variant"]`), 1}, {"q=reasoning", 2}, {"q=" + url.QueryEscape("推理"), 2}, {"q=" + url.QueryEscape("استدلال"), 2}, {"input_modalities=unknown", 2}, {"call_types=unknown", 1}, {"input_modalities=image&output_modalities=video", 0}, {"page=9223372036854775807&page_size=200", 3}} {
		var got page
		rr := read(tc.query)
		decodeData(t, rr, &got)
		if got.Total != tc.want {
			t.Errorf("%s total=%d want %d", tc.query, got.Total, tc.want)
		}
		if strings.Contains(tc.query, "922337") && len(got.Items) != 0 {
			t.Fatal("overflow page did not stay empty")
		}
	}
	for _, ids := range []string{"null", `{"id":"b-text"}`, `[""]`, strings.Repeat("a", 17000)} {
		if rr := read("ids=" + url.QueryEscape(ids)); rr.Code != 400 {
			t.Errorf("invalid IDs accepted: %d", rr.Code)
		}
	}
	for _, status := range []string{"stale", "failed", "pending"} {
		if err := model.DB.Model(&model.ModelEnrichment{}).Where("model = ?", "b-text").UpdateColumn("type_status", status).Error; err != nil {
			t.Fatal(err)
		}
		var got page
		decodeData(t, read("input_modalities=image"), &got)
		if got.Total != 0 {
			t.Errorf("%s modalities advertised", status)
		}
	}
	enrichment.TypeStatus = "manual"
	if err := model.DB.Save(&enrichment).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Model(&model.ModelMeta{}).Where("model = ?", "b-text").UpdateColumn("model_type", "image").Error; err != nil {
		t.Fatal(err)
	}
	var conflict page
	decodeData(t, read("input_modalities=image"), &conflict)
	if conflict.Total != 0 {
		t.Fatal("conflicting official snapshot overrode published type")
	}
}

func TestPlazaVendorAliasesShareFacetAndFilter(t *testing.T) {
	newTestDB(t)
	for _, meta := range []model.ModelMeta{{Model: "seedance-video", Vendor: "bytedance"}, {Model: "doubao-text", Vendor: "豆包"}, {Model: "other-model", Vendor: "custom"}} {
		if err := model.UpsertModelMeta(&meta); err != nil {
			t.Fatal(err)
		}
	}
	w := httptest.NewRecorder()
	PlazaFilters(w, httptest.NewRequest("GET", "/api/plaza/filters", nil))
	var facets struct {
		Vendors []struct {
			Value string
			Count int
		}
	}
	decodeData(t, w, &facets)
	if len(facets.Vendors) != 2 || facets.Vendors[0].Value != "bytedance" || facets.Vendors[0].Count != 2 {
		t.Fatalf("unexpected vendor facets: %+v", facets.Vendors)
	}
	for _, vendor := range []string{"bytedance", "豆包", "字节跳动"} {
		w = httptest.NewRecorder()
		PlazaListModels(w, httptest.NewRequest("GET", "/api/plaza/models?vendors="+url.QueryEscape(vendor), nil))
		var page struct {
			Total int
			Items []plazaRow
		}
		decodeData(t, w, &page)
		if page.Total != 2 || len(page.Items) != 2 || page.Items[0].Vendor != "bytedance" || page.Items[1].Vendor != "bytedance" {
			t.Fatalf("vendor %q: %+v", vendor, page)
		}
	}
}
