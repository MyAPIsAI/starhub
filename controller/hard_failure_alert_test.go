package controller

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/config"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
	"starhub/service"
	"starhub/setting"
	"strconv"
)

func TestOrdinaryRelayReportsOnlyConsecutiveHardFailures(t *testing.T) {
	newTestDB(t)
	for k, v := range map[string]string{"ROUTING_HARD_FAILURE_REPORT_MODE": "threshold", "ROUTING_HARD_FAILURE_THRESHOLD": "2", "ROUTING_HARD_FAILURE_THRESHOLD_WINDOW_SECONDS": "60", "ROUTING_PROTECTION_SOURCE": "talen", "NODE_NAME": "node", "RESOURCE_CATALOG_NOTIFY_URL": "http://127.0.0.1:1", "METRIC_AUTHORIZATION": "fixture-secret"} {
		t.Setenv(k, v)
	}
	previous := config.CurrentHardFailureRule().Rule
	t.Cleanup(func() {
		_ = config.ApplyHardFailureOptions(map[string]string{config.OptionHardFailureThreshold: strconv.Itoa(previous.Failures), config.OptionHardFailureWindow: strconv.Itoa(previous.WindowSeconds)})
	})
	if err := config.ApplyHardFailureOptions(map[string]string{config.OptionHardFailureThreshold: "2", config.OptionHardFailureWindow: "60"}); err != nil {
		t.Fatal(err)
	}
	status := 503
	duringAttempt := make(chan func(), 1)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case update := <-duringAttempt:
			update()
		default:
		}
		w.Header().Set("Content-Type", "application/json")
		if status != 200 {
			w.WriteHeader(status)
			fmt.Fprint(w, `{"error":{"code":"upstream_error"}}`)
			return
		}
		fmt.Fprint(w, `{"model":"alert-model","choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1}}`)
	}))
	defer provider.Close()
	ch := &model.Channel{Name: "alert-channel", Models: "alert-model", Group: "default", Status: 1, Type: 1, Key: "test", BaseURL: provider.URL, Weight: 1}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	_ = setting.UpdateRatio(setting.OptionKeyModelRatio, `{"alert-model":1}`)
	_ = setting.UpdateRatio(setting.OptionKeyCompletionRatio, `{"alert-model":1}`)
	s := model.RouteSnapshot{SnapshotVersion: "threshold-controller", Policy: json.RawMessage(`{"schema":1,"quality":{"enabled":true}}`), PolicyFingerprint: "threshold-policy", ScoreAlgorithmVersion: "five-dimension-v1", RatingAlgorithmVersion: "un-in-v1", PublishedAt: time.Now().UTC(), ResourceCount: 1, EligibleCount: 1}
	raw, _ := json.Marshal(map[string]any{"resource_id": fmt.Sprintf("%d:alert-model:t10", ch.ID), "channel_id": fmt.Sprint(ch.ID), "model_id": "alert-model", "model_name": "alert-model", "price_tier": 10, "quality_level": "S1", "state": "hot", "trend": "stable", "score": 90, "dim_scores": map[string]int{"success_rate": 99, "cost": 90, "speed": 90, "health": 99, "stability": 99}, "protection": map[string]any{"schema": 1, "endpoint_generation": model.ChannelEndpointGeneration(ch), "recovery_epoch": 1, "state_version": 1, "mode": "allowed"}})
	s.Items = []json.RawMessage{raw}
	s.Checksum = s.PolicyChecksum()
	if err := model.ApplyRoutingSnapshot(s, time.Now()); err != nil {
		t.Fatal(err)
	}
	_ = setting.UpdateResourceProviderMode(setting.OptionKeyResourceProviderMode, "local")
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { service.RunHardFailureAlerts(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	deadline := time.Now().Add(10 * time.Second)
	for !service.HardFailureAlertsHealth().Ready {
		if time.Now().After(deadline) {
			t.Fatal("collector unavailable", service.HardFailureAlertsHealth())
		}
		time.Sleep(10 * time.Millisecond)
	}
	u := newUser(t, "threshold-user", common.RoleUser, 1000000)
	token := mustToken(t, u.ID, 1000000)
	request := func() {
		r := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"alert-model","messages":[{"role":"user","content":"hello"}],"max_tokens":10}`))
		r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat))).ServeHTTP(w, r)
		if status == 200 && w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	advance := func(version, policy string) error {
		s.SnapshotVersion, s.PolicyFingerprint, s.PublishedAt = version, policy, time.Now().UTC()
		s.Checksum = s.PolicyChecksum()
		return model.ApplyRoutingSnapshot(s, time.Now())
	}
	request()
	change := make(chan error, 1)
	duringAttempt <- func() { change <- advance("in-flight-change", "new-policy") }
	request()
	if err := <-change; err != nil {
		t.Fatal(err)
	}
	for service.HardFailureAlertsHealth().Raised != 1 {
		if time.Now().After(deadline) {
			t.Fatal("ordinary route missing hard failure observations", service.HardFailureAlertsHealth())
		}
		time.Sleep(10 * time.Millisecond)
	}
	active, err := model.LoadActiveHardFailureAlerts(ctx)
	if err != nil || len(active) != 1 || active[0].PolicyFingerprint != "threshold-policy" || active[0].Source != "node" || active[0].Node != "node" || active[0].Contract != "hard-failure-streak-v2" {
		t.Fatalf("in-flight failure attributed to wrong snapshot: %+v, %v", active, err)
	}
	if err := advance("restored-policy", "threshold-policy"); err != nil {
		t.Fatal(err)
	}
	status = 200
	request()
	for service.HardFailureAlertsHealth().Recovered != 1 {
		if time.Now().After(deadline) {
			t.Fatal("recovery not observed", service.HardFailureAlertsHealth())
		}
		time.Sleep(10 * time.Millisecond)
	}
	var count int64
	model.DB.Model(&model.ResourceEventOutbox{}).Where("stream_sequence > 0").Count(&count)
	if count != 0 {
		t.Fatal("threshold traffic emitted stream packets")
	}
}
