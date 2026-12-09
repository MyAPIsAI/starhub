package controller

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/pkg/taskpricing"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/service"
)

func matrixContractFixture() taskpricing.Policy {
	p := videoPolicyFixture("expression")
	p.Schema, p.Engine, p.Expression, p.MaxChargeUSD = 2, taskpricing.MatrixEngine, "", "10"
	p.Matrix = &taskpricing.Matrix{Resolutions: []string{"480p", "720p", "1080p", "4k"}, VideoInputs: []string{"none", "video"}, TokenSource: "completion_tokens"}
	for _, resolution := range p.Matrix.Resolutions {
		for _, input := range p.Matrix.VideoInputs {
			rate := "37"
			if input == "video" {
				rate = "22"
			}
			p.Matrix.Rows = append(p.Matrix.Rows, taskpricing.MatrixRow{Resolution: resolution, VideoInput: input, Label: resolution + "-" + input, Status: "priced", BaseUSD: "0", UnitPrices: map[string]string{"tokens": rate}})
		}
	}
	return p
}

func TestVideoMatrixFrozenSettlementAcrossAdapters(t *testing.T) {
	for _, kind := range []int{channel.ChannelTypeOpenAI, channel.ChannelTypeTaskPlugin, channel.ChannelTypeArk} {
		t.Run(fmt.Sprint(kind), func(t *testing.T) {
			newTestDB(t)
			var sends atomic.Int64
			upstream := videoHTTPFixture(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "POST" {
					sends.Add(1)
					fmt.Fprint(w, `{"id":"matrix-job","status":"queued"}`)
					return
				}
				if kind == channel.ChannelTypeArk {
					fmt.Fprint(w, `{"id":"matrix-job","status":"succeeded","duration":4,"content":{"video_url":"https://example.test/result.mp4"},"usage":{"completion_tokens":20000,"total_tokens":25000}}`)
				} else {
					fmt.Fprint(w, `{"id":"matrix-job","status":"completed","seconds":4,"video":{"url":"https://example.test/result.mp4"},"usage":{"output_tokens":20000}}`)
				}
			}))
			ch := &model.Channel{Name: "matrix", Type: kind, Key: "fixture", BaseURL: upstream, Models: "sora-2", Group: "default", Status: 1}
			if kind == channel.ChannelTypeTaskPlugin {
				ch.TaskPluginID = saveExamplePlugin(t, "").ID
			}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			policy := matrixContractFixture()
			payload := `{"model":"sora-2","prompt":"matrix fixture","seconds":4,"size":"720x1280","n":1}`
			want, tier, itemCount := "740000000", "720p-none", 1
			if kind == channel.ChannelTypeArk {
				payload = `{"model":"sora-2","prompt":"matrix fixture","duration":4,"resolution":"720p","content":[{"type":"video_url","role":"reference_video","video_url":{"url":"https://example.test/ref.mp4"}},{"type":"image_url","image_url":{"url":"https://example.test/a.png"}},{"type":"image_url","image_url":{"url":"https://example.test/b.png"}}]}`
				policy.Matrix.Rows[3].BaseUSD = "0.1"
				policy.Matrix.Rows[3].UnitPrices["input_images"] = "0.02"
				want, tier, itemCount = "580000000", "720p-video", 3
			}
			version := publishVideoFixture(t, "sora-2", policy)
			user := newUser(t, "matrix-user", common.RoleUser, 100000000)
			key := mustToken(t, user.ID, 100000000)
			request := httptest.NewRequest("POST", "/v1/video/generations", strings.NewReader(payload))
			request.Header.Set("Content-Type", "application/json")
			request.Header.Set("Authorization", "Bearer "+key.PlaintextKey())
			response := httptest.NewRecorder()
			middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo))).ServeHTTP(response, request)
			if response.Code != 200 {
				t.Fatalf("matrix admission %d: %s", response.Code, response.Body.String())
			}
			var task model.Task
			if err := model.DB.First(&task).Error; err != nil {
				t.Fatal(err)
			}
			var snapshot struct {
				Version int `json:"version"`
			}
			if json.Unmarshal([]byte(task.PricingMeta), &snapshot) != nil || snapshot.Version != 5 {
				t.Fatalf("matrix schema was not frozen: %s", task.PricingMeta)
			}
			changed := matrixContractFixture()
			for i := range changed.Matrix.Rows {
				changed.Matrix.Rows[i].UnitPrices["tokens"] = "99"
			}
			publishVideoFixture(t, "sora-2", changed)
			for range 2 {
				if _, err := service.PollTask(context.Background(), &task); err != nil {
					t.Fatal(err)
				}
			}
			logs, count, err := model.ListLogs(user.ID, 1, 10, "")
			if err != nil || count != 1 || logs[0].ExactFeeNanoUSD != want || logs[0].PriceVersion != version || task.BillingStatus != "settled" || sends.Load() != 1 {
				t.Fatalf("matrix bill mismatch: %+v %+v %v", task, logs, err)
			}
			var evidence relay.BillingEvidence
			if json.Unmarshal([]byte(logs[0].BillingEvidence), &evidence) != nil || evidence.Video == nil || evidence.Video.MatchedTier != tier || len(evidence.Video.Items) != itemCount || evidence.Video.Sources["resolution"] != "request" {
				t.Fatalf("matrix trace missing: %s", logs[0].BillingEvidence)
			}
			if rebuilt, err := relay.RecomputeBilledNano(&logs[0]); err != nil || rebuilt != want {
				t.Fatalf("matrix replay failed: %s %v", rebuilt, err)
			}
			if err := model.VerifyMoneyLedger(user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestVideoMatrixUnpricedAdmissionAndHostFacts(t *testing.T) {
	newTestDB(t)
	var sends atomic.Int64
	upstream := videoHTTPFixture(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { sends.Add(1) }))
	if err := model.InsertChannel(&model.Channel{Name: "matrix", Type: channel.ChannelTypeOpenAI, Key: "fixture", BaseURL: upstream, Models: "sora-2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	policy := matrixContractFixture()
	policy.Matrix.Rows[2].Status = "unpriced"
	publishVideoFixture(t, "sora-2", policy)
	user := newUser(t, "unpriced-matrix", common.RoleUser, 100000000)
	key := mustToken(t, user.ID, 100000000)
	request := httptest.NewRequest("POST", "/v1/video/generations", strings.NewReader(`{"model":"sora-2","prompt":"fixture","size":"1280x720"}`))
	request.Header.Set("Authorization", "Bearer "+key.PlaintextKey())
	response := httptest.NewRecorder()
	middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo))).ServeHTTP(response, request)
	var reservations int64
	model.DB.Model(&model.QuotaReservation{}).Count(&reservations)
	if response.Code != 400 || sends.Load() != 0 || reservations != 0 {
		t.Fatalf("unpriced request moved money or reached upstream: %d %s sends=%d reservations=%d", response.Code, response.Body.String(), sends.Load(), reservations)
	}
	content := json.RawMessage(`[{"type":"video_url","video_url":{"url":"https://example.test/ref.mp4"}},{"type":"image_url","image_url":{"url":"https://example.test/image.png"}}]`)
	pd := &relay.PriceData{TaskPolicy: &policy, AmountUnit: common.MoneyUnitNano}
	frozen := &dto.TaskRequest{N: 1, Seconds: 4, Size: "720x1280", Extra: map[string]json.RawMessage{"content": content, "video_input": json.RawMessage(`"none"`)}}
	facts, err := relay.VideoResultFacts(pd, frozen, &dto.TaskResult{Status: "succeeded", Outputs: []string{"https://example.test/result.mp4"}, BillingFacts: map[string]string{"resolution": "480p", "video_input": "none", "input_images": "0", "completion_tokens": "20000"}})
	if err != nil || facts["resolution"] != "720p" || facts["video_input"] != "video" || facts["input_images"] != "1" {
		t.Fatalf("provider/client replaced host facts: %+v %v", facts, err)
	}
	if relay.ValidateVideoProviderSpec(pd, frozen, []byte(`{"size":"720x1280"}`)) == nil {
		t.Fatal("adapter discarded the reference video without rejection")
	}
	if relay.ValidateVideoProviderSpec(pd, &dto.TaskRequest{Size: "720x1280"}, []byte(`{"size":"720x1280","vendorBody":{"hidden_video":"https://example.test/hidden.mp4"}}`)) == nil {
		t.Fatal("opaque provider media bypassed the input contract")
	}
	body, _ := json.Marshal(map[string]any{"model": "sora-2", "prompt": "reference", "size": "720x1280", "extra": map[string]json.RawMessage{"content": content}})
	request = httptest.NewRequest("POST", "/v1/video/generations", strings.NewReader(string(body)))
	request.Header.Set("Authorization", "Bearer "+key.PlaintextKey())
	response = httptest.NewRecorder()
	middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo))).ServeHTTP(response, request)
	model.DB.Model(&model.QuotaReservation{}).Count(&reservations)
	if response.Code != 400 || sends.Load() != 0 || reservations != 0 {
		t.Fatalf("discarded reference input reached reservation or upstream: %d %s", response.Code, response.Body.String())
	}
}

func TestVideoMatrixCompileAndPreviewDoNotWrite(t *testing.T) {
	newTestDB(t)
	if err := model.InsertChannel(&model.Channel{Name: "matrix", Type: 1, Key: "fixture", BaseURL: "https://example.test", Models: "sora-2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	policy := matrixContractFixture()
	version := publishVideoFixture(t, "sora-2", policy)
	policy.Expression, policy.Matrix = policy.Matrix.Expression(), nil
	policy.MaxChargeUSD = ""
	body, _ := json.Marshal(map[string]any{"policy": policy})
	request := httptest.NewRequest("POST", "/api/model-pricing/sora-2/compile", strings.NewReader(string(body)))
	request.SetPathValue("model", "sora-2")
	response := httptest.NewRecorder()
	CompileVideoPricing(response, request)
	var output struct {
		Data struct {
			Policy taskpricing.Policy `json:"policy"`
		} `json:"data"`
	}
	if json.Unmarshal(response.Body.Bytes(), &output) != nil || response.Code != 200 || output.Data.Policy.Matrix == nil || len(output.Data.Policy.Matrix.Rows) != 8 || output.Data.Policy.MaxChargeUSD != "" {
		t.Fatalf("compile failed or invented a cap: %d %s", response.Code, response.Body.String())
	}
	policy.MaxChargeUSD = "10"
	body, _ = json.Marshal(map[string]any{"policy": policy, "group": "default", "status": "succeeded", "facts": map[string]string{"resolution": "720p", "video_input": "video", "completion_tokens": "20000", "input_images": "0"}})
	request = httptest.NewRequest("POST", "/api/model-pricing/sora-2/preview", strings.NewReader(string(body)))
	request.SetPathValue("model", "sora-2")
	response = httptest.NewRecorder()
	PreviewVideoPricing(response, request)
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"final_nano":"440000000"`) || !strings.Contains(response.Body.String(), `"matched_tier":"720p-video"`) {
		t.Fatalf("preview did not use the same engine: %d %s", response.Code, response.Body.String())
	}
	current, _ := model.OptionVersion()
	var reservations, logs int64
	model.DB.Model(&model.QuotaReservation{}).Count(&reservations)
	model.DB.Model(&model.Log{}).Count(&logs)
	if current != version || reservations != 0 || logs != 0 {
		t.Fatal("compile or preview changed money or pricing")
	}
}

func TestVideoMatrixConfirmedFreeKeepsOnlyMinimumHold(t *testing.T) {
	newTestDB(t)
	upstream := videoHTTPFixture(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			fmt.Fprint(w, `{"id":"free-matrix","status":"queued"}`)
			return
		}
		fmt.Fprint(w, `{"id":"free-matrix","status":"completed","video":{"url":"https://example.test/free.mp4"}}`)
	}))
	if err := model.InsertChannel(&model.Channel{Name: "free matrix", Type: 1, Key: "fixture", BaseURL: upstream, Models: "sora-2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	policy := matrixContractFixture()
	policy.Matrix.Rows[2].Status = "free"
	policy.Matrix.Rows[2].UnitPrices["tokens"] = "0"
	publishVideoFixture(t, "sora-2", policy)
	user := newUser(t, "free-matrix", common.RoleUser, 1)
	key := mustToken(t, user.ID, 1)
	request := httptest.NewRequest("POST", "/v1/video/generations", strings.NewReader(`{"model":"sora-2","prompt":"fixture","size":"1280x720"}`))
	request.Header.Set("Authorization", "Bearer "+key.PlaintextKey())
	response := httptest.NewRecorder()
	middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo))).ServeHTTP(response, request)
	if response.Code != 200 {
		t.Fatalf("free row incorrectly required the global cap: %d %s", response.Code, response.Body.String())
	}
	var task model.Task
	if err := model.DB.First(&task).Error; err != nil || task.Quota != 1 {
		t.Fatalf("free row hold is not one nano: %+v %v", task, err)
	}
	if _, err := service.PollTask(context.Background(), &task); err != nil {
		t.Fatal(err)
	}
	logs, count, err := model.ListLogs(user.ID, 1, 10, "")
	if err != nil || count != 1 || logs[0].ExactFeeNanoUSD != "0" || task.BillingStatus != "settled" {
		t.Fatalf("free matrix required missing tokens: %+v %+v %v", task, logs, err)
	}
	if err := model.VerifyMoneyLedger(user.ID); err != nil {
		t.Fatal(err)
	}
}

func TestVideoMatrixCompatibilityGatesInstancesAndPlugins(t *testing.T) {
	newTestDB(t)
	if err := model.InsertChannel(&model.Channel{Name: "matrix", Type: 1, Key: "fixture", BaseURL: "https://example.test", Models: "sora-2", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: "sora-2", ModelType: "video"}); err != nil {
		t.Fatal(err)
	}
	policy := matrixContractFixture()
	version, _ := model.OptionVersion()
	instance := model.OptionInstance{ID: "legacy-matrix-fixture", LastSeen: time.Now().Unix(), BillingSchema: 1, Version: version}
	if err := model.DB.Create(&instance).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := model.SaveVideoPolicy(context.Background(), "sora-2", policy, version, 1, false); err == nil || !strings.Contains(err.Error(), "older serving instances") {
		t.Fatalf("schema 1 instance admitted a schema 2 publication: %v", err)
	}
	current, _ := model.OptionVersion()
	if current != version {
		t.Fatal("failed compatibility check changed pricing")
	}
	if err := model.DB.Model(&model.OptionInstance{}).Where("id = ?", instance.ID).Update("billing_schema", 2).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := model.SaveVideoPolicy(context.Background(), "sora-2", policy, version, 1, false); err != nil {
		t.Fatal(err)
	}
	stored := saveExamplePlugin(t, "")
	ch := &model.Channel{Type: channel.ChannelTypeTaskPlugin, TaskPluginID: stored.ID}
	if !model.VideoPolicyChannelCompatible(ch, &policy) {
		t.Fatal("capable plugin was rejected")
	}
	var meta map[string]any
	if err := json.Unmarshal([]byte(stored.MetaJSON), &meta); err != nil {
		t.Fatal(err)
	}
	meta["billingSchema"] = 1
	raw, _ := json.Marshal(meta)
	if err := model.DB.Model(&model.TaskPlugin{}).Where("id = ?", stored.ID).Update("meta_json", string(raw)).Error; err != nil {
		t.Fatal(err)
	}
	if model.VideoPolicyChannelCompatible(ch, &policy) || !model.VideoPolicyChannelCompatible(ch, ptrVideoPolicy(videoPolicyFixture("per_token"))) {
		t.Fatal("plugin compatibility did not distinguish the contract schema")
	}
}

func ptrVideoPolicy(policy taskpricing.Policy) *taskpricing.Policy { return &policy }
