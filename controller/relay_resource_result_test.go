package controller

import (
	"context"
	"testing"
	"time"

	"starhub/metric"
	"starhub/model"
)

func TestChatCancellationNeverPollutesResourceMetrics(t *testing.T) {
	for _, tc := range []struct {
		name      string
		status    int
		confirmed metric.ResourceResult
		want      metric.ProductionCounts
		outcome   string
	}{
		{"cancel before headers", 0, metric.ResourceUnspecified, metric.ProductionCounts{}, "uncertain"},
		{"cancel after headers", 200, metric.ResourceUnspecified, metric.ProductionCounts{}, "uncertain"},
		{"confirmed failure survives cancel", 200, metric.ResourceFailure, metric.ProductionCounts{N: 1, F: 1}, "failure"},
		{"confirmed success survives cancel", 200, metric.ResourceSuccess, metric.ProductionCounts{N: 1, S: 1}, "success"},
		{"upstream rate limit survives cancel", 429, metric.ResourceUnspecified, metric.ProductionCounts{N: 1, F: 1}, "failure"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			metric.Reset()
			t.Cleanup(metric.Reset)
			now := time.Now().Truncate(time.Minute)
			metric.StartProduction(now.Add(-time.Minute))
			ctx, cancel := context.WithCancel(t.Context())
			span := metric.BeginRequest(metric.RequestMeta{Model: "cancellation", Stream: true})
			a := span.BeginAttempt(1)
			a.MarkSent()
			a.SetRouteMetadata(metric.AttemptMetadata{ResourceKey: "1:cancellation", Generation: "fixture"})
			a.RecordResourceResult(tc.confirmed)
			f := &relayFlow{ctx: ctx, span: span, attempt: a}
			cancel()
			f.finalizeResourceObservation(&model.Channel{ID: 1}, attemptResult{outcome: attemptUpstreamError, cause: context.Canceled, statusCode: tc.status}, tc.status)
			if tc.outcome == "uncertain" && f.routingTrace.Outcome != "cancelled" {
				t.Fatalf("routing trace misclassified cancellation: %+v", f.routingTrace)
			}
			span.EndAttempt(a, metric.AttemptUpstreamError, tc.status)
			batches := metric.ClosedProductionMinutes(now.Add(time.Minute))
			b := batches[len(batches)-1]
			if len(b.Attempts) != 1 || b.Attempts[0].Outcome != tc.outcome {
				t.Fatalf("wrong attempt: %+v", b.Attempts)
			}
			var counts metric.ProductionCounts
			for _, entry := range b.Entries {
				counts.N += entry.Counts.N
				counts.S += entry.Counts.S
				counts.F += entry.Counts.F
			}
			if counts != tc.want {
				t.Fatalf("counts=%+v want=%+v", counts, tc.want)
			}
			rows := metric.PlatformMetricRows(true, false, 0, time.Now().Unix())
			var n int64
			for _, row := range rows {
				n += row.TotalCount
			}
			if n != tc.want.N {
				t.Fatalf("platform still polluted: %+v", rows)
			}
		})
	}
}

func TestProviderReadCancellationDoesNotFreezeResourceFailure(t *testing.T) {
	metric.Reset()
	t.Cleanup(metric.Reset)
	ctx, cancel := context.WithCancel(t.Context())
	f := &relayFlow{ctx: ctx, attempt: metric.BeginRequest(metric.RequestMeta{}).BeginAttempt(1)}
	cancel()
	f.recordProviderReadFailure(context.Canceled)
	if f.attempt.ResourceResult() != metric.ResourceCancelled {
		t.Fatal("cancelled response read poisoned provider result")
	}
}
