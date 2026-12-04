package controller

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
	"starhub/setting"
)

func TestScoredRoutingHTTPSelectionFallbackAndSubsequentRecovery(t *testing.T) {
	newTestDB(t)
	if err := setting.UpdateRatio(setting.OptionKeyModelRatio, `{"cheap":1,"fallback":3}`); err != nil {
		t.Fatal(err)
	}
	var failing atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Model string `json:"model"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
		}
		if request.Model == "cheap" && failing.Load() {
			w.WriteHeader(503)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{"model":%q,"choices":[{"message":{"role":"assistant","content":"fixture"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2}}`, request.Model)
	}))
	defer upstream.Close()
	channels := []*model.Channel{}
	for _, name := range []string{"cheap", "fallback"} {
		ch := &model.Channel{Name: name, Models: name, Group: "default", Status: 1, Type: 1, Key: "fixture", BaseURL: upstream.URL, Weight: 1}
		if err := model.InsertChannel(ch); err != nil {
			t.Fatal(err)
		}
		channels = append(channels, ch)
	}
	u := newUser(t, "http-score-user", common.RoleUser, 1000000)
	token := mustToken(t, u.ID, 1000000)
	gateway := httptest.NewServer(middleware.RequestID(middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat))))))
	defer gateway.Close()
	request := func(name, want string) {
		t.Helper()
		body := fmt.Sprintf(`{"model":%q,"messages":[{"role":"user","content":"fixture"}],"max_tokens":100}`, name)
		r, err := http.NewRequestWithContext(t.Context(), "POST", gateway.URL+"/v1/chat/completions", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
		response, err := gateway.Client().Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		data, _ := io.ReadAll(response.Body)
		if response.StatusCode != 200 || response.Header.Get("X-MyAPIs-Actual-Model") != want {
			t.Fatalf("status=%d model=%s body=%s", response.StatusCode, response.Header.Get("X-MyAPIs-Actual-Model"), data)
		}
	}
	request("cheap", "cheap")
	publishControllerSnapshot(t, channels)
	if err := model.SaveRoutingGroupPolicy(model.RoutingGroupPolicy{GroupID: "default", RequireScored: true, MaxResourceRatio: "1", MinimumQuality: "S1"}); err != nil {
		t.Fatal(err)
	}
	request("myapis-auto", "cheap")
	failing.Store(true)
	request("myapis-auto", "fallback")
	failing.Store(false)
	request("myapis-auto", "cheap")
	var logs []model.Log
	if err := model.DB.Where("user_id=?", u.ID).Order("id").Find(&logs).Error; err != nil {
		t.Fatal(err)
	}
	if len(logs) != 4 {
		t.Fatalf("lost HTTP outcomes: %d", len(logs))
	}
	for i, entry := range logs {
		var trace struct {
			Attempts []model.RoutingTraceAttempt `json:"attempts"`
		}
		if err := json.Unmarshal([]byte(entry.RoutingEvidence), &trace); err != nil {
			t.Fatal(err)
		}
		want := "scored_instance"
		if i == 0 {
			want = "ordinary_channel"
		}
		if len(trace.Attempts) == 0 || trace.Attempts[0].Selection != want {
			t.Fatalf("phase %d: %+v", i, trace)
		}
		if i == 2 && (len(trace.Attempts) != 2 || trace.Attempts[0].Status != 503 || trace.Attempts[1].Status != 200 || !entry.RoutingFallback) {
			t.Fatalf("missing fallback evidence: %+v", trace)
		}
		if i == 3 && trace.Attempts[0].ChannelID != fmt.Sprint(channels[0].ID) {
			t.Fatal("healthy provider remained stuck")
		}
	}
	if err := model.VerifyMoneyLedger(u.ID); err != nil {
		t.Fatal(err)
	}
}
