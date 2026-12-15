package controller

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"starhub/common"
	"starhub/model"
	"starhub/setting"
)

func TestQuickstartCatalogFiltersBeforePagination(t *testing.T) {
	newTestDB(t)
	const video = "a-video-model"
	const chat = "z-chat-model"
	if err := setting.UpdatePricing(setting.OptionKeyModelPrice, `{"a-video-model":1,"z-chat-model":2}`); err != nil {
		t.Fatal(err)
	}
	type page struct {
		HasAvailable bool       `json:"has_available_models"`
		Items        []plazaRow `json:"items"`
	}
	list := func(filter string) page {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/plaza/models?sort=name_asc&available_only=1&page_size=1"+filter, nil)
		w := httptest.NewRecorder()
		PlazaListModels(w, r)
		var result struct {
			Data page `json:"data"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != http.StatusOK {
			t.Fatalf("catalog response=%d %s", w.Code, w.Body.String())
		}
		return result.Data
	}
	const chatOnly = "&chat_completions_only=1"
	if got := list(chatOnly); got.HasAvailable || len(got.Items) != 0 {
		t.Fatalf("expected an empty catalog, got %+v", got)
	}
	if err := model.InsertChannel(&model.Channel{Name: "Video fixture", Type: 1, Models: video,
		Group: "default", Status: common.ChannelStatusEnabled, ModelCapabilities: map[string]string{video: "VideoGeneration"}}); err != nil {
		t.Fatal(err)
	}
	if got := list(chatOnly); !got.HasAvailable || len(got.Items) != 0 {
		t.Fatalf("expected an available video with no chat candidate, got %+v", got)
	}
	if err := model.InsertChannel(&model.Channel{Name: "Chat fixture", Type: 1, Models: chat, Group: "default", Status: common.ChannelStatusEnabled}); err != nil {
		t.Fatal(err)
	}
	if got := list(""); len(got.Items) != 1 || got.Items[0].ID != video || !containsString(got.Items[0].Protocols, "OpenAI") {
		t.Fatalf("expected video with an OpenAI protocol label before the chat model, got %+v", got)
	}
	if got := list(chatOnly); !got.HasAvailable || len(got.Items) != 1 || got.Items[0].ID != chat || !got.Items[0].SupportsChatCompletions {
		t.Fatalf("expected chat on the first filtered page, got %+v", got)
	}
}

func TestPlazaAvailabilityRequiresConfiguredGroupButPreservesExplicitZero(t *testing.T) {
	newTestDB(t)
	if err := model.InsertChannel(&model.Channel{Name: "Coverage fixture", Type: 1, Models: "gpt-4o", Group: "default,vip,zero,missing", Status: common.ChannelStatusEnabled}); err != nil {
		t.Fatal(err)
	}
	if err := setting.UpdateRatio(setting.OptionKeyGroupRatio, `{"vip":0.8,"zero":0}`); err != nil {
		t.Fatal(err)
	}
	for _, group := range []string{"default", "missing", "vip", "zero"} {
		rows, err := buildPlazaRows(context.Background(), group, group, 0)
		if err != nil || len(rows) != 1 {
			t.Fatalf("rows: %v %v", rows, err)
		}
		row := rows[0]
		if !reflect.DeepEqual(row.AvailableGroups, []string{"vip", "zero"}) {
			t.Fatalf("unconfigured coverage advertised: %+v", row.AvailableGroups)
		}
		if group == "default" || group == "missing" {
			if row.IsAvailable || len(row.Protocols) != 0 || row.UnavailableReason == nil || *row.UnavailableReason != "group_not_configured" {
				t.Fatalf("unconfigured group advertised: %+v", row)
			}
		} else if !row.IsAvailable || len(row.Protocols) == 0 || row.UnavailableReason != nil {
			t.Fatalf("configured group hidden: %+v", row)
		}
	}
}
