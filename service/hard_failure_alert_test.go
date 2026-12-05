package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"starhub/config"
	"starhub/internal/hardfailure"
	"starhub/model"
)

func sampleAlert(t *testing.T, c *thresholdCollector, resource string, hard, success bool, at int64) hardFailureSample {
	t.Helper()
	status := 429
	if hard {
		status = 503
	}
	if success {
		status = 200
	}
	return hardFailureSample{Identity: hardfailure.Identity{Source: c.node, Node: c.node, ResourceKey: resource, EndpointGeneration: "g", RecoveryEpoch: 1, PolicyFingerprint: "p"}, Proof: hardfailure.Proof{AttemptID: uuid.NewString(), StartedAt: at - 1, EndedAt: at, Status: status}, Hard: hard, Success: success}
}

func alertCount(t *testing.T) int64 {
	t.Helper()
	var n int64
	if err := model.DB.Model(&model.HardFailureAlertOutbox{}).Count(&n).Error; err != nil {
		t.Fatal(err)
	}
	return n
}

func TestThresholdCollectorHealthyInterruptionAndRecovery(t *testing.T) {
	resourceTestDB(t)
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 2, WindowSeconds: 60}, "talen", "node", nil)
	ctx := context.Background()
	at := time.Now().Add(-time.Second).UnixMilli()
	feed := func(hard, success bool, when int64) hardFailureSample {
		x := sampleAlert(t, c, "1:m", hard, success, when)
		c.process(ctx, c.shard(x.Identity.Key()), x)
		return x
	}
	for i := 0; i < 1000; i++ {
		feed(false, true, at)
	}
	if alertCount(t) != 0 {
		t.Fatal("healthy traffic wrote alert events")
	}
	feed(true, false, at)
	feed(false, false, at+1)
	feed(true, false, at+2)
	if alertCount(t) != 0 {
		t.Fatal("non-hard result did not break streak")
	}
	feed(true, false, at+3)
	if alertCount(t) != 1 {
		t.Fatal("threshold did not emit exactly once")
	}
	feed(true, false, at+4)
	feed(false, true, at+5)
	if alertCount(t) != 1 {
		t.Fatal("success started before latest failure closed episode")
	}
	old := feed(false, true, at+6)
	if alertCount(t) != 2 {
		t.Fatal("new confirmed success did not recover")
	}
	// A recovered episode must not reopen under duplicate delivery.
	if err := DeliverHardFailureAlertsOnce(ctx); err != nil {
		t.Fatal(err)
	}
	_ = old
}

func TestThresholdCollectorBacksOffPersistenceAcrossHotResources(t *testing.T) {
	resourceTestDB(t)
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 2, WindowSeconds: 60}, "talen", "node", nil)
	ctx := context.Background()
	at := time.Now().Add(-time.Second).UnixMilli()
	first := "1:m"
	s := c.shard(sampleAlert(t, c, first, true, false, at).Identity.Key())
	var second string
	for i := 2; ; i++ {
		second = fmt.Sprintf("%d:m", i)
		if c.shard(sampleAlert(t, c, second, true, false, at).Identity.Key()) == s {
			break
		}
	}
	feed := func(key string, hard bool) {
		at++
		c.process(ctx, s, sampleAlert(t, c, key, hard, !hard, at))
	}
	var writes int
	failing := true
	const name = "test:threshold_persistence_backoff"
	if err := model.DB.Callback().Create().Before("gorm:create").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table == "hard_failure_alert_outboxes" {
			writes++
			if failing {
				tx.AddError(errors.New("injected persistence failure"))
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { model.DB.Callback().Create().Remove(name) })
	feed(first, true)
	feed(first, true)
	feed(second, true)
	feed(second, true)
	for i := 0; i < 100; i++ {
		feed(first, true)
	}
	c.retryWrites(ctx, s, 4)
	if writes != 1 || len(s.writes) != 2 || alertCount(t) != 0 {
		t.Fatalf("outage writes=%d pending states=%d", writes, len(s.writes))
	}
	firstState := s.writes[0]
	firstEvent := firstState.pending.EventID
	// Let the shard probe again while the first identity still backs off.
	s.nextWrite = time.Time{}
	failing = false
	c.retryWrites(ctx, s, 1)
	if writes != 2 || len(s.writes) != 1 || s.writes[0] != firstState || alertCount(t) != 1 {
		t.Fatal("second resource failed to progress independently")
	}
	firstState.retryAt = time.Time{}
	failing = true
	c.retryWrites(ctx, s, 1)
	if firstState.failedWrites != 2 || firstState.retryAt.Sub(time.Now()) <= model.ResourceEventRetryDelay(1) {
		t.Fatal("repeated failure did not extend identity backoff")
	}
	failing = false
	s.nextWrite, firstState.retryAt = time.Time{}, time.Time{}
	c.retryWrites(ctx, s, 1)
	if writes != 4 || len(s.writes) != 0 || alertCount(t) != 2 || firstState.active.EventID != firstEvent {
		t.Fatal("durable retry lost or duplicated a transition")
	}
	at += 10
	failing = true
	feed(first, false)
	for i := 0; i < 50; i++ {
		feed(first, false)
	}
	if writes != 5 || len(s.writes) != 1 || firstState.pending.Kind != "recovered" {
		t.Fatal("recovery retries were driven by incoming requests")
	}
	failing = false
	s.nextWrite, firstState.retryAt = time.Time{}, time.Time{}
	c.retryWrites(ctx, s, 1)
	if writes != 6 || firstState.active != nil || alertCount(t) != 3 {
		t.Fatal("pending recovery did not close the original episode")
	}
}

func TestThresholdCollectorLoadsSavedGatewayRule(t *testing.T) {
	resourceTestDB(t)
	ctx := context.Background()
	previous := config.CurrentHardFailureRule().Rule
	t.Cleanup(func() {
		_ = config.ApplyHardFailureOptions(map[string]string{config.OptionHardFailureThreshold: strconv.Itoa(previous.Failures), config.OptionHardFailureWindow: strconv.Itoa(previous.WindowSeconds)})
	})
	if err := model.SeedOptions(); err != nil {
		t.Fatal(err)
	}
	save := func(failures, window string) {
		t.Helper()
		options, err := model.ReadGatewayOptions(ctx)
		if err != nil {
			t.Fatal(err)
		}
		for i := range options.Options {
			switch options.Options[i].Key {
			case config.OptionHardFailureThreshold:
				options.Options[i].Value = failures
			case config.OptionHardFailureWindow:
				options.Options[i].Value = window
			}
		}
		if _, err := model.SaveGatewayOptions(ctx, options.Options, 1, options.Version); err != nil {
			t.Fatal(err)
		}
		if err := model.LoadOptionsToSettings(); err != nil {
			t.Fatal(err)
		}
	}
	save("3", "120")
	c, _ := newThresholdCollector(config.CurrentHardFailureRule().Rule, "talen", "node", nil)
	c.liveRule = true
	old := c.currentRule()
	at := time.Now().Add(-time.Second).UnixMilli()
	feed := func(key string, gen uint64, hard bool) {
		at += 5
		x := sampleAlert(t, c, key, hard, !hard, at)
		x.ruleGeneration = gen
		c.process(ctx, c.shard(x.Identity.Key()), x)
	}
	for range 3 {
		feed("1:active", old.Generation, true)
	}
	feed("2:partial", old.Generation, true)
	save("2", "300")
	newRule := c.currentRule()
	feed("2:partial", old.Generation, true)
	feed("2:partial", newRule.Generation, true)
	if alertCount(t) != 1 {
		t.Fatal("old evidence crossed the rule change")
	}
	feed("2:partial", old.Generation, false)
	feed("2:partial", newRule.Generation, true)
	feed("1:active", newRule.Generation, false)
	if alertCount(t) != 3 {
		t.Fatal("new rule or old recovery failed")
	}
	var rows []model.HardFailureAlertOutbox
	if err := model.DB.Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		a, err := decodeHardFailureAlert(row.Payload)
		if err != nil {
			t.Fatal(err)
		}
		want := old.Rule
		if a.ResourceKey == "2:partial" {
			want = hardfailure.Rule{Failures: 2, WindowSeconds: 300}
		}
		if a.Rule != want {
			t.Fatal("wrong persisted rule", a)
		}
	}
}

func TestThresholdCollectorRetainsWindowSuffix(t *testing.T) {
	resourceTestDB(t)
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 3, WindowSeconds: 60}, "talen", "node", nil)
	at := time.Now().Add(-90 * time.Second).UnixMilli()
	for i, seconds := range []int64{0, 50, 70, 80} {
		x := sampleAlert(t, c, "1:m", true, false, at+seconds*1000)
		c.process(context.Background(), c.shard(x.Identity.Key()), x)
		if i < 3 && alertCount(t) != 0 {
			t.Fatal("expired failure contributed to threshold")
		}
	}
	var row model.HardFailureAlertOutbox
	if err := model.DB.First(&row).Error; err != nil {
		t.Fatal("valid consecutive suffix was discarded", err)
	}
	a, err := decodeHardFailureAlert(row.Payload)
	if err != nil || a.FirstFailureAt != at+50000 || a.RaisedAt != at+80000 {
		t.Fatal("incorrect sliding window evidence", a, err)
	}
}

func TestThresholdCollectorQueueLossInvalidatesPartialStreak(t *testing.T) {
	resourceTestDB(t)
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 2, WindowSeconds: 60}, "talen", "node", nil)
	at := time.Now().Add(-time.Second).UnixMilli()
	x := sampleAlert(t, c, "1:m", true, false, at)
	s := c.shard(x.Identity.Key())
	c.process(context.Background(), s, x)
	for len(s.queue) < cap(s.queue) {
		s.queue <- x
	}
	c.enqueue(sampleAlert(t, c, "1:m", false, true, at+1))
	if c.dropped.Load() != 1 {
		t.Fatal("missing queue loss receipt")
	}
	for len(s.queue) > 0 {
		c.process(context.Background(), s, <-s.queue)
	}
	x.generation = s.generation
	x.Proof.AttemptID = uuid.NewString()
	x.Proof.EndedAt = at + 2
	c.process(context.Background(), s, x)
	if alertCount(t) != 0 {
		t.Fatal("lost success produced false consecutive failure")
	}
	x.Proof.AttemptID = uuid.NewString()
	x.Proof.EndedAt++
	c.process(context.Background(), s, x)
	if alertCount(t) != 1 {
		t.Fatal("fresh continuity never resumed")
	}
}

func TestThresholdCollectorRestartAndLateSuccessFence(t *testing.T) {
	resourceTestDB(t)
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 2, WindowSeconds: 60}, "talen", "node", nil)
	at := time.Now().Add(-time.Second).UnixMilli()
	ctx := context.Background()
	x := sampleAlert(t, c, "1:m", true, false, at)
	c.process(ctx, c.shard(x.Identity.Key()), x)
	x = sampleAlert(t, c, "1:m", true, false, at+1)
	c.process(ctx, c.shard(x.Identity.Key()), x)
	active, err := model.LoadActiveHardFailureAlerts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	restarted, err := newThresholdCollector(c.rule, "talen", c.node, active)
	if err != nil {
		t.Fatal(err)
	}
	x = sampleAlert(t, restarted, "1:m", false, true, at+2)
	x.Proof.StartedAt = at - 10
	restarted.process(ctx, restarted.shard(x.Identity.Key()), x)
	if alertCount(t) != 1 {
		t.Fatal("late old success cleared new failure")
	}
	x.Proof.StartedAt = time.Now().UnixMilli() + 1
	x.Proof.EndedAt = x.Proof.StartedAt + 1
	restarted.process(ctx, restarted.shard(x.Identity.Key()), x)
	if alertCount(t) != 2 {
		t.Fatal("persisted episode was lost on restart")
	}
}

func TestThresholdUpgradeRecoversLegacyEpisode(t *testing.T) {
	resourceTestDB(t)
	ctx := context.Background()
	rule := hardfailure.Rule{Failures: 2, WindowSeconds: 60}
	at := time.Now().Add(-time.Second).UnixMilli()
	collector, err := newThresholdCollector(rule, "talen", "node", nil)
	if err != nil {
		t.Fatal(err)
	}
	x := sampleAlert(t, collector, "1:m", true, false, at)
	old := hardfailure.Alert{Contract: hardfailure.LegacyContract, Identity: x.Identity, EpisodeID: uuid.NewString(), ContinuityID: uuid.NewString(), Kind: "raised", Sequence: 1, Rule: rule, RuleFingerprint: rule.Fingerprint(), FirstFailureAt: at, RaisedAt: at + 1, ObservedAt: at + 1, Evidence: []hardfailure.Proof{x.Proof, sampleAlert(t, collector, "1:m", true, false, at+1).Proof}}
	old.Source = "talen"
	old.EventID = hardfailure.EventID(old.EpisodeID, 1)
	if err := model.SaveHardFailureAlert(ctx, old); err != nil {
		t.Fatal(err)
	}
	active, err := model.LoadActiveHardFailureAlerts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	collector, err = newThresholdCollector(rule, "talen", "node", active)
	if err != nil {
		t.Fatal(err)
	}
	at = time.Now().UnixMilli() + 3
	feed := func(hard bool, when int64) {
		sample := sampleAlert(t, collector, "1:m", hard, !hard, when)
		collector.process(ctx, collector.shard(sample.Identity.Key()), sample)
	}
	feed(false, at)
	feed(true, at+1)
	feed(true, at+2)
	var rows []model.HardFailureAlertOutbox
	if err := model.DB.Find(&rows).Error; err != nil || len(rows) != 3 {
		t.Fatal("expected legacy raise/recovery and new raise", len(rows), err)
	}
	raw, err := json.Marshal(old)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		a, err := decodeHardFailureAlert(row.Payload)
		if err != nil {
			t.Fatal(err)
		}
		if a.EpisodeID == old.EpisodeID {
			if a.Source != "talen" || a.Contract != hardfailure.LegacyContract || (a.Kind == "raised" && row.Payload != string(raw)) {
				t.Fatal("legacy identity or payload changed", a)
			}
		} else if a.Contract != hardfailure.Contract || a.Source != "node" || a.Kind != "raised" {
			t.Fatal("new episode has wrong identity", a)
		}
	}
}

func TestThresholdCollectorConcurrentThresholdIsSingleEpisode(t *testing.T) {
	resourceTestDB(t)
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 20, WindowSeconds: 60}, "talen", "node", nil)
	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); c.enqueue(sampleAlert(t, c, "1:m", true, false, time.Now().UnixMilli())) }()
	}
	wg.Wait()
	s := c.shard((hardfailure.Identity{Source: "node", Node: "node", ResourceKey: "1:m", EndpointGeneration: "g", RecoveryEpoch: 1, PolicyFingerprint: "p"}).Key())
	for len(s.queue) > 0 {
		c.process(context.Background(), s, <-s.queue)
	}
	if alertCount(t) != 1 {
		t.Fatal("concurrent observations emitted duplicate incidents")
	}
}

func TestThresholdCollectorUnknownContextBreaksPartialStreak(t *testing.T) {
	resourceTestDB(t)
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 2, WindowSeconds: 60}, "talen", "node", nil)
	at := time.Now().Add(-time.Second).UnixMilli()
	x := sampleAlert(t, c, "1:m", true, false, at)
	s := c.shard(x.Identity.Key())
	c.process(context.Background(), s, x)
	c.contextLoss.Add(1)
	x = sampleAlert(t, c, "1:m", true, false, at+1)
	x.contextGeneration = c.contextLoss.Load()
	c.process(context.Background(), s, x)
	if alertCount(t) != 0 {
		t.Fatal("identity observation gap extended an old streak")
	}
	x = sampleAlert(t, c, "1:m", true, false, at+2)
	x.contextGeneration = c.contextLoss.Load()
	c.process(context.Background(), s, x)
	if alertCount(t) != 1 {
		t.Fatal("new context did not establish fresh continuity")
	}
}

func TestThresholdCollectorLossRequiresFreshRecovery(t *testing.T) {
	for _, loss := range []string{"queue", "identity", "invalid"} {
		t.Run(loss, func(t *testing.T) {
			resourceTestDB(t)
			c, _ := newThresholdCollector(hardfailure.Rule{Failures: 2, WindowSeconds: 60}, "talen", "node", nil)
			at := time.Now().Add(-time.Second).UnixMilli()
			ctx := context.Background()
			x := sampleAlert(t, c, "1:m", true, false, at)
			s := c.shard(x.Identity.Key())
			c.process(ctx, s, x)
			x = sampleAlert(t, c, "1:m", true, false, at+1)
			c.process(ctx, s, x)
			switch loss {
			case "queue":
				s.generation++
			case "identity":
				c.contextLoss.Add(1)
			case "invalid":
				x.Proof.AttemptID = "invalid"
				c.process(ctx, s, x)
			}
			x = sampleAlert(t, c, "1:m", false, true, time.Now().UnixMilli())
			x.Proof.StartedAt = at + 2
			x.generation, x.contextGeneration = s.generation, c.contextLoss.Load()
			c.process(ctx, s, x)
			if alertCount(t) != 1 {
				t.Fatal("pre-gap success closed an episode despite missing evidence")
			}
			x.Proof.AttemptID = uuid.NewString()
			x.Proof.StartedAt = time.Now().UnixMilli() + 1
			x.Proof.EndedAt = x.Proof.StartedAt + 1
			c.process(ctx, s, x)
			if alertCount(t) != 2 {
				t.Fatal("fresh post-gap success did not close the episode")
			}
		})
	}
}

func TestThresholdDeliveryRetriesExactEventAndPreservesLegacyQueue(t *testing.T) {
	resourceTestDB(t)
	t.Setenv("ROUTING_HARD_FAILURE_REPORT_MODE", "threshold")
	t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", "1")
	t.Setenv("METRIC_AUTHORIZATION", "private-fixture-service-key")
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 2, WindowSeconds: 60}, "talen", "node", nil)
	at := time.Now().Add(-time.Second).UnixMilli()
	for i := 0; i < 2; i++ {
		x := sampleAlert(t, c, "1:m", true, false, at+int64(i))
		c.process(context.Background(), c.shard(x.Identity.Key()), x)
	}
	legacy := model.ResourceEventOutbox{ID: "legacy-head", StreamSequence: 1, StreamStartedAt: 1, Payload: `{}`, Path: "/internal/routing/hard-failure-events"}
	if err := model.DB.Create(&legacy).Error; err != nil {
		t.Fatal(err)
	}
	legacyUnsequenced := model.ResourceEventOutbox{ID: "legacy-unsequenced", Path: "/internal/routing/hard-failure-events", Payload: `{}`}
	if err := model.DB.Create(&legacyUnsequenced).Error; err != nil {
		t.Fatal(err)
	}
	calls := 0
	var first []byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != hardfailure.Path || r.Header.Get("Authorization") != "Bearer private-fixture-service-key" || r.Header.Get("X-Protection-Node") != "node" {
			t.Error("invalid sparse alert transport")
		}
		var a hardfailure.Alert
		if err := json.NewDecoder(r.Body).Decode(&a); err != nil {
			t.Error(err)
		}
		raw, _ := json.Marshal(a)
		if calls == 1 {
			first = raw
			w.WriteHeader(503)
			return
		}
		if string(first) != string(raw) {
			t.Error("retry mutated the event")
		}
		fmt.Fprintf(w, `{"event_id":%q,"accepted":true,"disposition":"duplicate"}`, a.EventID)
	}))
	defer server.Close()
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", server.URL)
	if err := model.QueueRoutingWatermark(time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := DeliverResourceEventsOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if calls != 0 {
		t.Fatal("threshold mode sent legacy stream")
	}
	if err := DeliverHardFailureAlertsOnce(context.Background()); err == nil {
		t.Fatal("missing retry error")
	}
	if err := DeliverHardFailureAlertsOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if calls != 1 {
		t.Fatal("backoff bypassed")
	}
	model.DB.Model(&model.HardFailureAlertOutbox{}).Where("delivered_at = 0").Update("next_attempt_at", 0)
	if err := DeliverHardFailureAlertsOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	var row model.HardFailureAlertOutbox
	model.DB.First(&row)
	if row.DeliveredAt == 0 || calls != 2 {
		t.Fatal("missing exact acknowledgement", row, calls)
	}
	if err := model.DB.First(&legacy, "id = ?", legacy.ID).Error; err != nil || legacy.DeliveredAt != 0 || legacy.Attempts != 0 {
		t.Fatal("legacy evidence changed", legacy, err)
	}
	if err := model.DB.First(&legacyUnsequenced, "id = ?", legacyUnsequenced.ID).Error; err != nil || legacyUnsequenced.Attempts != 0 || legacyUnsequenced.DeliveredAt != 0 {
		t.Fatal("unsequenced legacy stream bypassed threshold mode", legacyUnsequenced, err)
	}
}

func TestThresholdAlertCrossProjectFixture(t *testing.T) {
	resourceTestDB(t)
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 5, WindowSeconds: 1800}, "talen", "node", nil)
	at := time.Now().Add(-time.Second).UnixMilli()
	for i := 0; i < 5; i++ {
		x := sampleAlert(t, c, "1:m", true, false, at+int64(i))
		c.process(context.Background(), c.shard(x.Identity.Key()), x)
	}
	var row model.HardFailureAlertOutbox
	if err := model.DB.First(&row).Error; err != nil {
		t.Fatal(err)
	}
	if path := os.Getenv("STARHUB_THRESHOLD_FIXTURE"); path != "" {
		if err := os.WriteFile(path, []byte(row.Payload), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := decodeHardFailureAlert(row.Payload); err != nil {
		t.Fatal(err)
	}
}

func TestThresholdLiveReceiverAndLostAcknowledgement(t *testing.T) {
	endpoint := os.Getenv("STARHUB_THRESHOLD_LIVE_URL")
	if endpoint == "" {
		t.Skip("isolated receiver not configured")
	}
	resourceTestDB(t)
	t.Setenv("ROUTING_HARD_FAILURE_REPORT_MODE", "threshold")
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", endpoint)
	t.Setenv("METRIC_AUTHORIZATION", "fixture-secret")
	c, _ := newThresholdCollector(hardfailure.Rule{Failures: 5, WindowSeconds: 1800}, "talen", "node", nil)
	at := time.Now().Add(-time.Second).UnixMilli()
	for i := 0; i < 5; i++ {
		x := sampleAlert(t, c, "1:m", true, false, at+int64(i))
		c.process(context.Background(), c.shard(x.Identity.Key()), x)
	}
	name := "test:lost_threshold_receipt"
	if err := model.DB.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table == "hard_failure_alert_outboxes" {
			tx.AddError(errors.New("injected lost sender acknowledgement"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	if DeliverHardFailureAlertsOnce(context.Background()) == nil {
		t.Fatal("missing sender receipt write failure")
	}
	model.DB.Callback().Update().Remove(name)
	if err := DeliverHardFailureAlertsOnce(context.Background()); err != nil {
		t.Fatal("receiver did not accept immutable retry", err)
	}
	x := sampleAlert(t, c, "1:m", false, true, at+10)
	x.Proof.StartedAt = at + 5
	c.process(context.Background(), c.shard(x.Identity.Key()), x)
	if err := DeliverHardFailureAlertsOnce(context.Background()); err != nil {
		t.Fatal("recovery delivery failed", err)
	}
	var pending int64
	model.DB.Model(&model.HardFailureAlertOutbox{}).Where("delivered_at = 0").Count(&pending)
	if pending != 0 {
		t.Fatal("unconfirmed live contract", pending)
	}
}
