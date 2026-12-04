package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"starhub/middleware"
	"starhub/model"
)

func TestConcurrentStreamingRelayPreservesMoneyAndEveryAdmissionOutcome(t *testing.T) {
	env := setupRelayApp(t)
	middleware.ResetConcurrency()
	middleware.ConfigureConcurrency(50, 0)
	t.Cleanup(func() { middleware.ConfigureConcurrency(50, 0) })
	entered, release := make(chan struct{}, 60), make(chan struct{})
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
	results, rejected := make(chan apiResult, 60), make(chan struct{}, 60)
	start := make(chan struct{})
	var workers sync.WaitGroup
	for range 60 {
		workers.Go(func() {
			<-start
			result := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, map[string]any{"model": "gpt-4o-mini", "stream": true, "max_tokens": 20, "messages": []map[string]string{{"role": "user", "content": "fixture"}}})
			results <- result
			if result.Status == 429 {
				rejected <- struct{}{}
			}
		})
	}
	close(start)
	deadline := time.After(30 * time.Second)
	for range 50 {
		select {
		case <-entered:
		case <-deadline:
			unblock()
			workers.Wait()
			t.Fatal("fifty admitted requests did not reach the upstream")
		}
	}
	for range 10 {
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
	if successes != 50 || limits != 10 {
		t.Fatal(successes, limits)
	}
	if _, err := model.ReplayRequestObservations(context.Background(), 64); err != nil {
		t.Fatal(err)
	}
	var rows []model.Log
	if err := model.DB.Where("request_path = ?", "/v1/chat/completions").Find(&rows).Error; err != nil || len(rows) != 60 {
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
}
