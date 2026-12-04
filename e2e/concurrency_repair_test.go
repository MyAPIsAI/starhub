package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"sync"
	"testing"
	"time"

	"starhub/middleware"
	"starhub/model"
)

func TestConcurrentStreamingRelayPreservesMoneyAndEveryAdmissionOutcome(t *testing.T) {
	runConcurrentRelayTier(t, 60, 50)
}

func TestTieredIsolatedStreamingCapacity(t *testing.T) {
	for _, tier := range []struct{ load, limit int }{{10, 50}, {50, 50}, {120, 100}} {
		t.Run(fmt.Sprintf("load_%d_limit_%d", tier.load, tier.limit), func(t *testing.T) { runConcurrentRelayTier(t, tier.load, tier.limit) })
	}
}

func runConcurrentRelayTier(t *testing.T, load, limit int) {
	t.Helper()
	accepted := min(load, limit)
	env := setupRelayApp(t)
	middleware.ResetConcurrency()
	middleware.ConfigureConcurrency(int64(limit), 0)
	// Raise independent RPM limits so this fixture measures concurrency admission.
	middleware.ConfigureRateLimits(1000, 1000)
	middleware.ConfigureTokenRateLimit(1000)
	middleware.ConfigureModelRateLimit(1000)
	t.Cleanup(func() { middleware.ConfigureConcurrency(50, 0) })
	entered, release := make(chan struct{}, load), make(chan struct{})
	var releaseOnce sync.Once
	unblock := func() { releaseOnce.Do(func() { close(release) }) }
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		entered <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"fixture\"}}]}\n\n")
		fmt.Fprint(w, "data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":1}}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	t.Cleanup(upstream.Close)
	t.Cleanup(unblock)
	createChannelID(t, env, map[string]any{"name": "concurrent-fixture", "key": upstreamKey, "base_url": upstream.URL, "models": "gpt-4o-mini"})
	results, rejected := make(chan apiResult, load), make(chan struct{}, load)
	durations := make(chan float64, load)
	start := make(chan struct{})
	var workers sync.WaitGroup
	for range load {
		workers.Go(func() {
			<-start
			started := time.Now()
			result := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, map[string]any{"model": "gpt-4o-mini", "stream": true, "max_tokens": 20, "messages": []map[string]string{{"role": "user", "content": "fixture"}}})
			results <- result
			durations <- float64(time.Since(started).Microseconds()) / 1000
			if result.Status == 429 {
				rejected <- struct{}{}
			}
		})
	}
	loadStarted := time.Now()
	close(start)
	deadline := time.After(30 * time.Second)
	for range accepted {
		select {
		case <-entered:
		case <-deadline:
			unblock()
			workers.Wait()
			t.Fatalf("%d admitted requests did not reach the upstream", accepted)
		}
	}
	for range load - accepted {
		select {
		case <-rejected:
		case <-deadline:
			unblock()
			workers.Wait()
			t.Fatal("excess requests were not rejected at admission")
		}
	}
	unblock()
	workers.Wait()
	elapsed := time.Since(loadStarted)
	close(results)
	successes, limits := 0, 0
	for result := range results {
		switch result.Status {
		case 200:
			successes++
		case 429:
			limits++
		default:
			t.Errorf("unexpected relay result: %d %s", result.Status, result.Body)
		}
	}
	if successes != accepted || limits != load-accepted {
		t.Fatal(successes, limits)
	}
	if _, err := model.ReplayRequestObservations(context.Background(), 64); err != nil {
		t.Fatal(err)
	}
	var rows []model.Log
	if err := model.DB.Where("request_path = ?", "/v1/chat/completions").Find(&rows).Error; err != nil || len(rows) != load {
		t.Fatal("admission outcomes were lost", len(rows), err)
	}
	for _, row := range rows {
		if row.HTTPStatus == 200 && (row.Status != 1 || !row.ResponseCompleted || row.FirstContentMS == nil || row.ResponseDurationMS == nil || *row.FirstContentMS > *row.ResponseDurationMS) {
			t.Fatalf("stream settlement or observation failed: %+v", row)
		}
		if row.HTTPStatus == 429 && (!row.AdmissionRejected || row.UpstreamAttempts != 0 || row.ErrorCode != "account_concurrency_exceeded") {
			t.Fatal("rejection misattributed to the provider", row)
		}
	}
	var pending int64
	if err := model.DB.Model(&model.QuotaSettlement{}).Where("completed_at = 0").Count(&pending).Error; err != nil || pending != 0 {
		t.Fatal("settlement backlog remains", pending, err)
	}
	if err := model.VerifyMoneyLedger(env.rootID); err != nil {
		t.Fatal(err)
	}
	close(durations)
	latencies := []float64{}
	for duration := range durations {
		latencies = append(latencies, duration)
	}
	sort.Float64s(latencies)
	t.Logf("isolated fixture load=%d account_limit=%d rpm_limits=1000 success=%d rejected=%d duration=%s requests_per_second=%.2f latency_ms_p50=%.2f p95=%.2f p99=%.2f money_ledger=verified logs=complete", load, limit, successes, limits, elapsed, float64(load)/elapsed.Seconds(), latencies[(load*50+99)/100-1], latencies[(load*95+99)/100-1], latencies[(load*99+99)/100-1])

}
