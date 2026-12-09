package controller

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/pkg/billingexpr"
	"starhub/pkg/taskpricing"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/service"
	"starhub/setting"
)

func videoPolicyFixture(mode string) taskpricing.Policy {
	p := taskpricing.Policy{Schema: 1, Mode: mode, Currency: "USD", DurationSource: "request", MaxSeconds: 60, MaxOutputs: 1, UsageWaitSeconds: 60, OnFailure: "refund", OnCancel: "refund"}
	switch mode {
	case "per_request":
		p.PerRequestUSD = "0.20"
	case "per_token":
		rate := "8"
		p.OutputPerM = &rate
		p.MaxChargeUSD = "1"
	case "expression":
		p.Expression = "total_output_seconds * 0.05"
		p.Engine = taskpricing.Engine
		p.MaxChargeUSD = "1"
	}
	return p
}

type videoFixtureTransport struct{ handler http.Handler }

func (fixture videoFixtureTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.URL.Host != "video.test" {
		return nil, fmt.Errorf("unexpected fixture host %s", request.URL.Host)
	}
	response := httptest.NewRecorder()
	fixture.handler.ServeHTTP(response, request)
	return response.Result(), nil
}

func videoHTTPFixture(t *testing.T, handler http.Handler) string {
	t.Helper()
	previous := http.DefaultTransport
	http.DefaultTransport = videoFixtureTransport{handler: handler}
	t.Cleanup(func() { http.DefaultTransport = previous })
	return "https://video.test"
}

func publishVideoFixture(t *testing.T, name string, p taskpricing.Policy) int64 {
	t.Helper()
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: name, ModelType: "video", Tags: "video"}); err != nil {
		t.Fatal(err)
	}
	version, err := model.OptionVersion()
	if err != nil {
		t.Fatal(err)
	}
	version, err = model.SaveVideoPolicy(context.Background(), name, p, version, 1, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := model.LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	return version
}

func TestVideoContractsChargeNativeAndPluginWithFrozenPrices(t *testing.T) {
	for _, plugin := range []bool{false, true} {
		for _, mode := range []string{"per_request", "per_token", "expression", "free"} {
			t.Run(fmt.Sprintf("plugin=%v/%s", plugin, mode), func(t *testing.T) {
				newTestDB(t)
				var sends, polls atomic.Int64
				upstream := videoHTTPFixture(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					if r.Method == "POST" {
						sends.Add(1)
						fmt.Fprint(w, `{"id":"contract-task","status":"queued"}`)
						return
					}
					polls.Add(1)
					usage := `{"output_tokens":20000}`
					if mode != "per_token" {
						usage = `{"output_tokens":-1}`
					}
					fmt.Fprintf(w, `{"id":"contract-task","status":"completed","seconds":8,"video":{"url":"https://example.test/contract.mp4"},"usage":%s}`, usage)
				}))
				ch := &model.Channel{Name: "video contract", Type: channel.ChannelTypeOpenAI, Key: "fixture", BaseURL: upstream, Models: "sora-2", Group: "default", Status: common.ChannelStatusEnabled}
				if plugin {
					ch.Type = channel.ChannelTypeTaskPlugin
					ch.TaskPluginID = saveExamplePlugin(t, "").ID
				}
				if err := model.InsertChannel(ch); err != nil {
					t.Fatal(err)
				}
				policy := videoPolicyFixture(mode)
				if mode == "free" {
					policy = videoPolicyFixture("per_request")
					policy.PerRequestUSD = "0"
				}
				original := publishVideoFixture(t, "sora-2", policy)
				user := newUser(t, "video-contract", common.RoleUser, 10000000)
				key := mustToken(t, user.ID, 10000000)
				request := httptest.NewRequest("POST", "/v1/video/generations", strings.NewReader(`{"model":"sora-2","prompt":"fixture","seconds":8,"n":1}`))
				request.Header.Set("Authorization", "Bearer "+key.PlaintextKey())
				request.Header.Set("Content-Type", "application/json")
				response := httptest.NewRecorder()
				middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo))).ServeHTTP(response, request)
				if response.Code != 200 {
					t.Fatalf("submission %d: %s", response.Code, response.Body.String())
				}
				var task model.Task
				if err := model.DB.First(&task).Error; err != nil {
					t.Fatal(err)
				}
				if task.BillingStatus != "reserved" {
					t.Fatalf("no durable contract reservation: %+v", task)
				}
				if mode == "free" && task.Quota != 1 {
					t.Fatalf("free task did not retain the minimum recoverable hold: %+v", task)
				}
				changed := videoPolicyFixture("per_request")
				changed.PerRequestUSD = "0.99"
				publishVideoFixture(t, "sora-2", changed)
				if _, err := service.PollTask(context.Background(), &task); err != nil {
					t.Fatal(err)
				}
				if _, err := service.PollTask(context.Background(), &task); err != nil {
					t.Fatal(err)
				}
				want := map[string]int64{"per_request": 200000000, "per_token": 160000000, "expression": 400000000, "free": 0}[mode]
				logs, count, err := model.ListLogs(user.ID, 1, 10, "")
				if err != nil || count != 1 || logs[0].ExactFeeNanoUSD != fmt.Sprint(want) || logs[0].PriceVersion != original || task.BillingStatus != "settled" {
					t.Fatalf("unexpected frozen bill: task=%+v logs=%+v err=%v", task, logs, err)
				}
				if sends.Load() != 1 || polls.Load() != 1 {
					t.Fatalf("duplicate upstream work: submits=%d polls=%d", sends.Load(), polls.Load())
				}
				if rebuilt, err := relay.RecomputeBilledNano(&logs[0]); err != nil || rebuilt != fmt.Sprint(want) {
					t.Fatalf("cannot recompute bill: %s %v", rebuilt, err)
				}
				if err := model.VerifyMoneyLedger(user.ID); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}

func TestVideoContractDeliveredTaskWaitsAndRefundsOrSettlesOnce(t *testing.T) {
	for _, expire := range []bool{false, true} {
		t.Run(fmt.Sprintf("expire=%v", expire), func(t *testing.T) {
			newTestDB(t)
			var measured atomic.Bool
			var durationOnly atomic.Bool
			var polls atomic.Int64
			upstream := videoHTTPFixture(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "POST" {
					fmt.Fprint(w, `{"id":"delayed","status":"queued"}`)
					return
				}
				polls.Add(1)
				usage := ""
				if measured.Load() {
					usage = `,"usage":{"output_tokens":20000}`
				}
				if durationOnly.Load() {
					usage = `,"seconds":4`
				}
				fmt.Fprintf(w, `{"id":"delayed","status":"completed","video":{"url":"https://example.test/ready.mp4"}%s}`, usage)
			}))
			ch := &model.Channel{Name: "delayed usage", Type: 1, Key: "fixture", BaseURL: upstream, Models: "sora-2", Group: "default", Status: 1}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			policy := videoPolicyFixture("expression")
			policy.DurationSource = "upstream"
			policy.Expression = "completion_tokens * 8 / 1000000 + total_output_seconds * 0"
			publishVideoFixture(t, "sora-2", policy)
			user := newUser(t, "delayed-video", common.RoleUser, 10000000)
			key := mustToken(t, user.ID, 10000000)
			pd := relay.NewPriceData("sora-2", "default")
			pd.AmountUnit = common.MoneyUnitNano
			id := common.NewNanoReservationID()
			pre, err := relay.PreConsumeQuotaAmount(user.ID, key.ID, false, 1000000000, id)
			if err != nil {
				t.Fatal(err)
			}
			raw, err := json.Marshal(relay.TaskBillingSnapshot{PriceData: *pd})
			if err != nil {
				t.Fatal(err)
			}
			task := &model.Task{TaskID: "delayed", Platform: "sora", Action: "video", Model: "sora-2", UserID: user.ID, TokenID: key.ID, ChannelID: ch.ID, Group: "default", Status: "submitted", BillingStatus: "reserved", Quota: pre, QuotaReservationID: id, RequestMeta: `{"model":"sora-2","prompt":"fixture","seconds":4,"n":1}`, PricingMeta: string(raw)}
			if err := model.InsertTask(task); err != nil {
				t.Fatal(err)
			}
			if _, err := service.PollTask(context.Background(), task); err != nil {
				t.Fatal(err)
			}
			if task.Status != "succeeded" || task.BillingStatus != "awaiting_usage" || task.UsageDeadline <= time.Now().Unix() || len(model.TaskOutputURLs(task.ResultMeta)) != 1 {
				t.Fatalf("delivery or usage deadline lost: %+v", task)
			}
			pending, err := model.ListPendingTasks(100)
			if err != nil || len(pending) != 1 {
				t.Fatalf("delivered task fell out of recovery: %+v %v", pending, err)
			}
			deadline := task.UsageDeadline
			if expire {
				if err := model.DB.Model(task).Update("usage_deadline", time.Now().Add(-time.Second).Unix()).Error; err != nil {
					t.Fatal(err)
				}
			} else {
				durationOnly.Store(true)
				if _, err := service.PollTask(context.Background(), task); err != nil {
					t.Fatal(err)
				}
				if task.BillingStatus != "awaiting_usage" || task.UsageDeadline != deadline {
					t.Fatalf("partial usage extended the deadline or ended billing: %+v", task)
				}
				durationOnly.Store(false)
				measured.Store(true)
			}
			fresh, err := model.GetTaskByID(task.ID)
			if err != nil {
				t.Fatal(err)
			}
			if err := model.DB.Exec(`CREATE TRIGGER reject_video_bill BEFORE INSERT ON logs BEGIN SELECT RAISE(ABORT,'injected'); END`).Error; err != nil {
				t.Fatal(err)
			}
			if _, err := service.PollTask(context.Background(), fresh); err == nil {
				t.Fatal("expected transactional log failure")
			}
			if err := model.DB.Exec("DROP TRIGGER reject_video_bill").Error; err != nil {
				t.Fatal(err)
			}
			frozen, err := model.GetTaskByID(task.ID)
			if err != nil {
				t.Fatal(err)
			}
			if frozen.BillingStatus != "settling" || frozen.PendingStatus != "succeeded" {
				t.Fatalf("settlement intent missing: %+v", frozen)
			}
			for i := 0; i < 2; i++ {
				if _, err := service.PollTask(context.Background(), frozen); err != nil {
					t.Fatal(err)
				}
			}
			logs, count, err := model.ListLogs(user.ID, 1, 10, "")
			want := "160000000"
			billing := "settled"
			if expire {
				want = "0"
				billing = "refunded"
			}
			if err != nil || count != 1 || logs[0].ExactFeeNanoUSD != want || frozen.Status != "succeeded" || frozen.BillingStatus != billing {
				t.Fatalf("unexpected recovered outcome: %+v %+v %v", frozen, logs, err)
			}
			if !expire && frozen.UsageDeadline != deadline {
				t.Fatal("usage deadline was extended")
			}
			if err := model.VerifyMoneyLedger(user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestVideoPolicyRollbackAndLegacyWriteGuards(t *testing.T) {
	newTestDB(t)
	if err := model.InsertChannel(&model.Channel{Name: "policies", Type: 1, Key: "fixture", BaseURL: "https://example.test", Models: "video-a,video-b", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	first := publishVideoFixture(t, "video-a", videoPolicyFixture("per_request"))
	changed := videoPolicyFixture("per_request")
	changed.PerRequestUSD = "0.30"
	publishVideoFixture(t, "video-a", changed)
	changed.PerRequestUSD = "0.40"
	publishVideoFixture(t, "video-b", changed)
	version, _ := model.OptionVersion()
	if _, err := model.RollbackVideoPolicy(context.Background(), "video-a", first, version, 1); err != nil {
		t.Fatal(err)
	}
	if err := model.LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	if a, b := setting.TaskPricingPolicy("video-a"), setting.TaskPricingPolicy("video-b"); a.PerRequestUSD != "0.20" || b.PerRequestUSD != "0.40" {
		t.Fatalf("rollback changed another model: %+v %+v", a, b)
	}
	if _, err := model.SaveOption(setting.OptionKeyModelPrice, `{"video-a":0.01}`, 1); !errors.Is(err, model.ErrVideoPolicyWrite) {
		t.Fatalf("legacy override was accepted: %v", err)
	}
	response := httptest.NewRecorder()
	request := httptest.NewRequest("PUT", "/api/option", strings.NewReader(`{"key":"model_price","value":"{\"video-a\":0.01}"}`))
	UpdateOption(response, request)
	if response.Code != http.StatusConflict {
		t.Fatalf("legacy contract writes must return a conflict: %d %s", response.Code, response.Body.String())
	}
	if _, err := model.RollbackOption(first, version, 1); !errors.Is(err, model.ErrVideoPolicyWrite) {
		t.Fatalf("whole-map rollback was accepted: %v", err)
	}
	if err := model.ReservePricedQuota(1, 1, false, 1, []model.PricingRequirement{{Model: "video-a", Version: first}}, common.NewNanoReservationID()); !errors.Is(err, model.ErrPricingNotReady) {
		t.Fatalf("stale price admitted: %v", err)
	}
}

func TestVideoPolicyDecimalPrecisionAndCaps(t *testing.T) {
	value, err := billingexpr.EvalDecimal("(0.1 + 0.2 - 0.3) == 0 ? 0.000000001 : 0.9", map[string]string{})
	if err != nil || value.FloatString(9) != "0.000000001" {
		t.Fatalf("decimal precision lost: %v %v", value, err)
	}
	p := videoPolicyFixture("expression")
	p.Expression = "completion_tokens * 8 / 1000000"
	p.MaxChargeUSD = "0.1"
	pd := &relay.PriceData{TaskPolicy: &p, AmountUnit: common.MoneyUnitNano, GroupRatio: 2, OtherRatio: 1}
	charge, evidence, err := relay.VideoPolicyCharge(pd, map[string]string{"completion_tokens": "20000"}, "succeeded", "")
	if err != nil || charge != 100000000 || evidence.CappedUSD != "0.220000000" {
		t.Fatalf("final cap applied incorrectly: %d %+v %v", charge, evidence, err)
	}
	p.PerRequestUSD = "0"
	p.Mode = "per_request"
	p.Engine = ""
	p.Expression = ""
	p.MaxChargeUSD = ""
	charge, _, err = relay.VideoPolicyCharge(pd, map[string]string{}, "succeeded", "")
	if err != nil || charge != 0 {
		t.Fatalf("explicit free price changed mode: %d %v", charge, err)
	}
}

func TestVideoPolicyArkPreservesDeliveryAndTerminalChargingRules(t *testing.T) {
	for _, tc := range []struct {
		status, mode string
		billFailure  bool
		want         string
		state        string
	}{
		{"succeeded", "per_request", false, "200000000", "settled"},
		{"succeeded", "per_token", false, "160000000", "settled"},
		{"succeeded", "expression", false, "200000000", "settled"},
		{"failed", "per_token", false, "0", "refunded"},
		{"cancelled", "per_token", false, "0", "refunded"},
		{"failed", "per_token", true, "160000000", "settled"},
	} {
		t.Run(tc.status+tc.mode+fmt.Sprint(tc.billFailure), func(t *testing.T) {
			newTestDB(t)
			upstream := videoHTTPFixture(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprintf(w, `{"id":"ark","status":%q,"duration":4,"content":{"video_url":"https://example.test/ark.mp4"},"usage":{"completion_tokens":20000}}`, tc.status)
			}))
			ch := &model.Channel{Name: "Ark contract", Type: channel.ChannelTypeArk, Key: "fixture", BaseURL: upstream, Models: "ark-video", Group: "default", Status: 1}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			policy := videoPolicyFixture(tc.mode)
			if tc.billFailure {
				policy.OnFailure = "usage"
			}
			publishVideoFixture(t, "ark-video", policy)
			user := newUser(t, "ark-contract", common.RoleUser, 10000000)
			key := mustToken(t, user.ID, 10000000)
			pd := relay.NewPriceData("ark-video", "default")
			pd.AmountUnit = common.MoneyUnitNano
			id := common.NewNanoReservationID()
			reserve, err := relay.VideoReservation(pd)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := relay.PreConsumeQuotaAmount(user.ID, key.ID, false, reserve, id); err != nil {
				t.Fatal(err)
			}
			raw, _ := json.Marshal(relay.TaskBillingSnapshot{PriceData: *pd})
			task := &model.Task{TaskID: "ark", Platform: "ark-video", Action: "video", Model: "ark-video", UserID: user.ID, TokenID: key.ID, ChannelID: ch.ID, Group: "default", Status: "submitted", BillingStatus: "reserved", Quota: reserve, QuotaReservationID: id, RequestMeta: `{"model":"ark-video","prompt":"fixture","seconds":4,"n":1}`, PricingMeta: string(raw)}
			if err := model.InsertTask(task); err != nil {
				t.Fatal(err)
			}
			if _, err := service.PollTask(context.Background(), task); err != nil {
				t.Fatal(err)
			}
			logs, total, err := model.ListLogs(user.ID, 1, 10, "")
			if err != nil || total != 1 || logs[0].ExactFeeNanoUSD != tc.want || task.Status != tc.status || task.BillingStatus != tc.state {
				t.Fatalf("Ark terminal contract mismatch: %+v %+v %v", task, logs, err)
			}
			if err := model.VerifyMoneyLedger(user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestVideoPolicyRejectsUnsafeBranchesAndRetainsExplicitFree(t *testing.T) {
	for _, expression := range []string{"task_status == 1 ? 0.2 : 1 / 0", "-0.01", "completion_tokens / seconds", "floor(0.99999999999) - 0.5"} {
		p := videoPolicyFixture("expression")
		p.Expression = expression
		if p.Validate() == nil {
			t.Fatalf("unsafe expression published: %s", expression)
		}
	}
	p := videoPolicyFixture("per_token")
	zero := "0"
	p.OutputPerM = &zero
	value, err := p.BaseUSD(map[string]string{})
	if err != nil || value.Sign() != 0 {
		t.Fatalf("explicit zero rate required fabricated usage: %v %v", value, err)
	}
}

func TestVideoContractConcurrentPollsCommitOneBill(t *testing.T) {
	newTestDB(t)
	var arrivals atomic.Int64
	gate := make(chan struct{})
	upstream := videoHTTPFixture(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if arrivals.Add(1) == 2 {
			close(gate)
		}
		select {
		case <-gate:
		case <-r.Context().Done():
			return
		}
		fmt.Fprint(w, `{"id":"concurrent-video","status":"completed","video":{"url":"https://example.test/ready.mp4"},"usage":{"output_tokens":20000}}`)
	}))
	ch := &model.Channel{Name: "concurrent video", Type: channel.ChannelTypeOpenAI, Key: "fixture", BaseURL: upstream, Models: "sora-2", Group: "default", Status: 1}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	publishVideoFixture(t, "sora-2", videoPolicyFixture("per_token"))
	user := newUser(t, "concurrent-video", common.RoleUser, 10000000)
	key := mustToken(t, user.ID, 10000000)
	pd := relay.NewPriceData("sora-2", "default")
	pd.AmountUnit = common.MoneyUnitNano
	id := common.NewNanoReservationID()
	pre, err := relay.PreConsumeQuotaAmount(user.ID, key.ID, false, 1000000000, id)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(relay.TaskBillingSnapshot{PriceData: *pd})
	task := &model.Task{TaskID: "concurrent-video", Platform: "sora", Action: "video", Model: "sora-2", UserID: user.ID, TokenID: key.ID, ChannelID: ch.ID, Group: "default", Status: "submitted", BillingStatus: "reserved", Quota: pre, QuotaReservationID: id, RequestMeta: `{"model":"sora-2","prompt":"fixture","seconds":4,"n":1}`, PricingMeta: string(raw)}
	if err := model.InsertTask(task); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	errorsCh := make(chan error, 2)
	for range 2 {
		copy := *task
		wg.Go(func() {
			_, err := service.PollTask(ctx, &copy)
			errorsCh <- err
		})
	}
	wg.Wait()
	close(errorsCh)
	for err := range errorsCh {
		if err != nil {
			t.Fatal(err)
		}
	}
	stored, err := model.GetTaskByID(task.ID)
	logs, total, logErr := model.ListLogs(user.ID, 1, 10, "")
	if err != nil || logErr != nil || total != 1 || logs[0].ExactFeeNanoUSD != "160000000" || stored.BillingStatus != "settled" || stored.PendingStatus != "" {
		t.Fatalf("concurrent settlement diverged: %+v %+v %v %v", stored, logs, err, logErr)
	}
	if err := model.VerifyMoneyLedger(user.ID); err != nil {
		t.Fatal(err)
	}
}

func TestVideoPricingPreviewDerivesHostFactsWithoutWriting(t *testing.T) {
	newTestDB(t)
	if err := model.InsertChannel(&model.Channel{Name: "preview", Type: 1, Key: "fixture", BaseURL: "https://example.test", Models: "preview-video", Group: "default", Status: 1}); err != nil {
		t.Fatal(err)
	}
	policy := videoPolicyFixture("per_token")
	version := publishVideoFixture(t, "preview-video", policy)
	body, _ := json.Marshal(map[string]any{
		"policy": policy, "group": "default", "status": "succeeded",
		"facts": map[string]string{"completion_tokens": "20000", "prompt_tokens": "1000", "seconds": "4", "n": "999", "output_count": "999", "task_status": "0", "total_tokens": "0"},
	})
	request := httptest.NewRequest("POST", "/api/model-pricing/preview-video/preview", strings.NewReader(string(body)))
	request.SetPathValue("model", "preview-video")
	response := httptest.NewRecorder()
	PreviewVideoPricing(response, request)
	var envelope struct {
		Data struct {
			FinalNano   string                    `json:"final_nano"`
			ReserveNano string                    `json:"reserve_nano"`
			Evidence    relay.VideoPolicyEvidence `json:"evidence"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil || response.Code != 200 || envelope.Data.FinalNano != "160000000" || envelope.Data.ReserveNano != "1000000000" || envelope.Data.Evidence.Facts["n"] != "1" || envelope.Data.Evidence.Facts["output_count"] != "1" || envelope.Data.Evidence.Facts["total_tokens"] != "21000" {
		t.Fatalf("invalid preview: status=%d body=%s err=%v", response.Code, response.Body.String(), err)
	}
	current, err := model.OptionVersion()
	var logs, reservations int64
	if err != nil || current != version {
		t.Fatalf("preview changed pricing version: %d %v", current, err)
	}
	if err := model.DB.Model(&model.Log{}).Count(&logs).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Model(&model.QuotaReservation{}).Count(&reservations).Error; err != nil {
		t.Fatal(err)
	}
	if logs != 0 || reservations != 0 {
		t.Fatalf("preview moved money: logs=%d reservations=%d", logs, reservations)
	}
}
