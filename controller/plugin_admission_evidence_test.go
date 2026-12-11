package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/setting"
)

func TestPluginAdmissionKeepsOriginalQuotaEvidence(t *testing.T) {
	for _, scope := range []string{"account", "token_lifetime", "token_period"} {
		t.Run(scope, func(t *testing.T) {
			newTestDB(t)
			if err := setting.UpdatePricing(setting.OptionKeyModelPrice, `{"sora-2":0.01}`); err != nil {
				t.Fatal(err)
			}
			plugin := saveExamplePlugin(t, "")
			var hits atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hits.Add(1); t.Error("rejected plugin reached upstream") }))
			defer upstream.Close()
			ch := &model.Channel{Name: "evidence-plugin", Type: channel.ChannelTypeTaskPlugin, TaskPluginID: plugin.ID, Key: "fixture-upstream", BaseURL: upstream.URL, Models: "sora-2", Group: "default", Status: 1, Weight: 1}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			quota, keyQuota := int64(1000000), int64(1000000)
			if scope == "account" {
				quota = 1
			}
			if scope == "token_lifetime" {
				keyQuota = 1
			}
			u := newUser(t, "plugin-evidence", common.RoleUser, quota)
			key := mustToken(t, u.ID, keyQuota)
			if scope == "token_period" {
				if err := model.UpdateTokenFields(key.ID, map[string]any{"quota_period": "daily", "period_quota_limit": int64(1)}); err != nil {
					t.Fatal(err)
				}
			}
			r := httptest.NewRequest("POST", "/v1/video/generations", strings.NewReader(`{"model":"sora-2","prompt":"fixture","seconds":8,"n":2}`))
			r.Header.Set("Authorization", "Bearer "+key.PlaintextKey())
			r.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo)))).ServeHTTP(w, r)
			wantStatus := 403
			if scope == "account" {
				wantStatus = 402
			}
			var entry model.Log
			if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
				t.Fatal(err)
			}
			if w.Code != wantStatus || entry.AdmissionEvidence == nil || entry.AdmissionEvidence.Scope != scope || entry.AdmissionEvidence.AvailableNano != "2000" || hits.Load() != 0 {
				t.Fatalf("lost plugin evidence: status=%d body=%s log=%+v", w.Code, w.Body, entry)
			}
			var tasks int64
			model.DB.Model(&model.Task{}).Count(&tasks)
			after, _ := model.GetUserByID(u.ID)
			if tasks != 0 || after.Quota != quota {
				t.Fatal("rejection partially submitted or debited")
			}
		})
	}
}
