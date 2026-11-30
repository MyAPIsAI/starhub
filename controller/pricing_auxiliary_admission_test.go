package controller

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"gorm.io/gorm"
	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/dto"
	"starhub/setting"
)

func TestPricingFencesAuxiliaryAdmissions(t *testing.T) {
	for _, kind := range []string{"image", "video", "plugin", "realtime"} {
		t.Run(kind, func(t *testing.T) {
			newTestDB(t)
			var calls atomic.Int64
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				w.Header().Set("Content-Type", "application/json")
				if kind == "image" {
					fmt.Fprint(w, `{"data":[{"url":"https://example.test/fixture.png"}]}`)
				} else {
					fmt.Fprint(w, `{"id":"fixture-job","status":"queued"}`)
				}
			}))
			defer server.Close()
			name := "sora-2"
			if kind == "image" || kind == "realtime" {
				name = "aux-model"
			}
			ch := &model.Channel{Name: "aux pricing", Type: 1, Models: name, BaseURL: server.URL, Key: "fixture", Group: "default", Status: 1}
			if kind == "plugin" {
				ch.Type = 61
				ch.TaskPluginID = saveExamplePlugin(t, "").ID
			}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			if kind == "plugin" {
				if _, err := model.SaveOption(setting.OptionKeyModelPrice, `{"sora-2":0.01}`, 1); err != nil {
					t.Fatal(err)
				}
				if err := model.LoadOptionsToSettings(); err != nil {
					t.Fatal(err)
				}
			}
			version, err := model.SaveOption(setting.OptionKeyModelRatio, fmt.Sprintf(`{%q:2}`, name), 1)
			if err != nil {
				t.Fatal(err)
			}
			if err := model.DB.Create(&model.ModelIdentifierChange{OldModel: "old", NewModel: name, Digest: "fixture-" + kind, Impact: "{}", PricingVersion: version}).Error; err != nil {
				t.Fatal(err)
			}
			user := newUser(t, "aux-pricing", common.RoleUser, 10_000_000)
			token := mustToken(t, user.ID, 10_000_000)
			failReload := true
			model.DB.Callback().Query().Before("gorm:query").Register("aux-pricing:reload", func(tx *gorm.DB) {
				_, where := tx.Statement.Clauses["WHERE"]
				if failReload && tx.Statement.Table == "options" && !where {
					tx.AddError(errors.New("fixture unavailable"))
				}
			})
			defer model.DB.Callback().Query().Remove("aux-pricing:reload")
			path, body, method := "/v1/video/generations", `{"model":"sora-2","prompt":"fixture","seconds":4,"n":1}`, "POST"
			handler := middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo)))
			if kind == "image" {
				path, body = "/v1/images/generations", `{"model":"aux-model","prompt":"fixture","n":1,"size":"1024x1024"}`
				handler = middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayImageGenerations)))
			}
			if kind == "realtime" {
				path, body, method = "/v1/realtime?model=aux-model", "", "GET"
				handler = middleware.TokenAuth(http.HandlerFunc(relay.RelayRealtime))
			}
			send := func() *httptest.ResponseRecorder {
				r := httptest.NewRequest(method, path, strings.NewReader(body))
				r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
				r.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, r)
				return w
			}
			blocked := send()
			if blocked.Code != 503 || calls.Load() != 0 {
				t.Fatalf("stale auxiliary admission: %d %s calls=%d", blocked.Code, blocked.Body, calls.Load())
			}
			var holds, tasks int64
			model.DB.Model(&model.QuotaReservation{}).Count(&holds)
			model.DB.Model(&model.Task{}).Count(&tasks)
			if holds != 0 || tasks != 0 {
				t.Fatal("stale pricing created a hold or task")
			}
			if kind == "realtime" {
				return
			}
			failReload = false
			response := send()
			if response.Code != 200 || calls.Load() != 1 {
				t.Fatalf("auxiliary recovery: %d %s calls=%d", response.Code, response.Body, calls.Load())
			}
			if kind != "image" {
				var task model.Task
				if err := model.DB.First(&task).Error; err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(task.PricingMeta, fmt.Sprintf(`"price_version":%d`, version)) {
					t.Fatalf("missing task price version: %s", task.PricingMeta)
				}
			}
		})
	}
}
