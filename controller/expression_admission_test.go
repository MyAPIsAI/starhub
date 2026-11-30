package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/dto"
	"starhub/setting"
)

func TestInvalidExpressionsRejectBeforeMoneyOrUpstream(t *testing.T) {
	for _, tc := range []struct {
		name, path, body string
		kind             int
		inbound          dto.InboundFormat
		handler          http.HandlerFunc
	}{
		{"Chat", "/v1/chat/completions", `{"model":"expr-model","messages":[{"role":"user","content":"ping"}]}`, 1, dto.InboundOpenAI, RelayChat},
		{"Responses", "/v1/responses", `{"model":"expr-model","input":"ping"}`, 1, dto.InboundOpenAI, RelayResponses},
		{"Claude", "/v1/messages", `{"model":"expr-model","messages":[{"role":"user","content":"ping"}],"max_tokens":16}`, 14, dto.InboundClaude, RelayClaudeChat},
		{"Gemini", "/v1beta/models/expr-model:generateContent", `{"contents":[{"parts":[{"text":"ping"}]}]}`, 25, dto.InboundGemini, RelayGemini},
		{"Image", "/v1/images/generations", `{"model":"expr-model","prompt":"ping","n":1,"size":"1024x1024"}`, 1, dto.InboundOpenAI, RelayImageGenerations},
		{"Video", "/v1/video/generations", `{"model":"expr-model","prompt":"ping","seconds":4,"n":1}`, 1, dto.InboundOpenAI, RelayTaskSubmitVideo},
		{"Plugin", "/v1/video/generations", `{"model":"sora-2","prompt":"ping","seconds":4,"n":1}`, 61, dto.InboundOpenAI, RelayTaskSubmitVideo},
		{"Realtime", "/v1/realtime?model=expr-model", "", 1, dto.InboundOpenAI, relay.RelayRealtime},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			var hits atomic.Int64
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hits.Add(1); w.WriteHeader(500) }))
			defer server.Close()
			name := "expr-model"
			if tc.kind == 61 {
				name = "sora-2"
			}
			ch := &model.Channel{Name: "expression admission", Type: tc.kind, Models: name, BaseURL: server.URL, Key: "fixture", Group: "default", Status: 1}
			if tc.kind == 61 {
				ch.TaskPluginID = saveExamplePlugin(t, "").ID
			}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			if _, err := model.SaveOption(setting.OptionKeyModelPriceExpr, fmt.Sprintf(`{%q:"1 / 0"}`, name), 1); err != nil {
				t.Fatal(err)
			}
			if err := model.LoadOptionsToSettings(); err != nil {
				t.Fatal(err)
			}
			user := newUser(t, "expression-admission", common.RoleUser, 1000000)
			token := mustToken(t, user.ID, 1000000)
			handler := middleware.TokenAuth(middleware.Distribute(tc.inbound)(tc.handler))
			method := "POST"
			if tc.name == "Realtime" {
				handler = middleware.TokenAuth(tc.handler)
				method = "GET"
			}
			r := httptest.NewRequest(method, tc.path, strings.NewReader(tc.body))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != 503 || !strings.Contains(w.Body.String(), relay.ErrPricingExpression.Error()) || hits.Load() != 0 {
				t.Fatalf("invalid expression was admitted: %d %s hits=%d", w.Code, w.Body, hits.Load())
			}
			var reservations, tasks int64
			model.DB.Model(&model.QuotaReservation{}).Count(&reservations)
			model.DB.Model(&model.Task{}).Count(&tasks)
			after, _ := model.GetUserByID(user.ID)
			key, _ := model.GetTokenByID(token.ID)
			if reservations != 0 || tasks != 0 || after.Quota != user.Quota || after.QuotaRemainderNano != 0 || key.RemainQuota != token.RemainQuota {
				t.Fatal("invalid pricing created money movements or task state")
			}
		})
	}
}
