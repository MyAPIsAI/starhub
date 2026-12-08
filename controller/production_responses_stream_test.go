package controller

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"starhub/common"
	"starhub/metric"
	"starhub/relay/dto"
)

type responsesObservedWriter struct {
	*httptest.ResponseRecorder
	beforeWrite func([]byte) error
}

func (w *responsesObservedWriter) Write(p []byte) (int, error) {
	if err := w.beforeWrite(p); err != nil {
		return 0, err
	}
	return w.ResponseRecorder.Write(p)
}

func TestResponsesStreamProductionObservations(t *testing.T) {
	delta := func(kind, value string) string {
		return fmt.Sprintf("data: {\"type\":%q,\"delta\":%q}\n\n", kind, value)
	}
	text := delta("response.output_text.delta", "hello")
	completed := "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"r\",\"status\":\"completed\",\"usage\":{\"input_tokens\":15,\"output_tokens\":7}}}\n\n"
	failed := "data: {\"type\":\"response.failed\",\"response\":{\"id\":\"r\",\"status\":\"failed\"}}\n\n"
	for _, tc := range []struct {
		name, wire                              string
		first, missing, unknown, interrupted    int64
		result                                  metric.ResourceResult
		json, writeFailure, readFailure, cancel bool
	}{
		{name: "text", wire: text + completed, first: 1, result: metric.ResourceSuccess},
		{name: "tool", wire: delta("response.function_call_arguments.delta", "{}") + completed, first: 1, result: metric.ResourceSuccess},
		{name: "custom tool", wire: delta("response.custom_tool_call_input.delta", "code") + completed, first: 1, result: metric.ResourceSuccess},
		{name: "reasoning", wire: delta("response.reasoning_text.delta", "think") + completed, first: 1, result: metric.ResourceSuccess},
		{name: "reasoning summary", wire: delta("response.reasoning_summary_text.delta", "think") + completed, first: 1, result: metric.ResourceSuccess},
		{name: "refusal", wire: delta("response.refusal.delta", "refused") + completed, first: 1, result: metric.ResourceSuccess},
		{name: "empty", wire: delta("response.output_text.delta", "") + completed, unknown: 1, result: metric.ResourceSuccess},
		{name: "heartbeat", wire: ": heartbeat\n\n" + completed, unknown: 1, result: metric.ResourceSuccess},
		{name: "unknown delta", wire: delta("vendor.delta", "unknown") + text + completed, unknown: 1, result: metric.ResourceSuccess},
		{name: "failed before content", wire: failed, missing: 1, result: metric.ResourceFailure},
		{name: "failed after content", wire: text + failed, first: 1, interrupted: 1, result: metric.ResourceFailure},
		{name: "EOF after content", wire: text, first: 1, interrupted: 1, result: metric.ResourceFailure},
		{name: "read error after content", wire: text, readFailure: true, first: 1, interrupted: 1, result: metric.ResourceFailure},
		{name: "EOF before content", wire: ": heartbeat\n\n", missing: 1, result: metric.ResourceFailure},
		{name: "malformed data", wire: "data: {\n\n", missing: 1, result: metric.ResourceFailure},
		{name: "contradictory terminal", wire: "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"r\",\"status\":\"failed\"}}\n\n", missing: 1, result: metric.ResourceFailure},
		{name: "contradictory success", wire: "data: {\"type\":\"response.failed\",\"response\":{\"id\":\"r\",\"status\":\"completed\"}}\n\n", missing: 1, result: metric.ResourceFailure},
		{name: "JSON fallback", wire: `{"id":"r","status":"completed","usage":{"input_tokens":15,"output_tokens":7}}`, json: true, unknown: 1, result: metric.ResourceSuccess},
		{name: "client write failure", wire: text + completed, writeFailure: true, result: metric.ResourceCancelled},
		{name: "client cancellation", wire: ": heartbeat\n\n", cancel: true, result: metric.ResourceCancelled},
		{name: "terminal delivery failure", wire: completed, writeFailure: true, unknown: 1, result: metric.ResourceSuccess},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			metric.Reset()
			t.Cleanup(metric.Reset)
			now := time.Now().Truncate(time.Minute)
			metric.StartProduction(now.Add(-time.Minute))
			user := newUser(t, "responses-observation", common.RoleUser, 10000000)
			token := mustToken(t, user.ID, 1000000)
			ch := responsesTestChannel(t, "http://unused.invalid", 1)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			writer := &responsesObservedWriter{ResponseRecorder: httptest.NewRecorder()}
			flow := newRelayFlow(ctx, writer, relayRequest{userID: user.ID, tokenID: token.ID, group: "default", userGroup: "default", modelName: "gpt-4o", stream: true, protocol: "OpenAI"}, dto.InboundOpenAI, "responses")
			defer flow.finish()
			flow.attempt = flow.span.BeginAttempt(ch.ID)
			flow.attempt.SetRouteMetadata(metric.AttemptMetadata{Generation: "g"})
			flow.attempt.MarkSent()
			writer.beforeWrite = func(p []byte) error {
				// This assertion runs before the downstream writer can block.
				if tc.first == 1 && strings.Contains(string(p), `"delta":`) && flow.attempt.FirstContentLatency(true) <= 0 {
					t.Error("content was written before the upstream observation")
				}
				if tc.cancel {
					cancel()
				}
				if tc.writeFailure {
					return io.ErrClosedPipe
				}
				return nil
			}
			var body io.Reader = strings.NewReader(tc.wire)
			if tc.readFailure {
				body = io.MultiReader(body, iotest.ErrReader(io.ErrUnexpectedEOF))
			}
			contentType := "text/event-stream"
			if tc.json {
				contentType = "application/json"
			}
			resp := &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(body)}
			res := relayResponsesStream(flow, ch, resp, &dto.ResponsesRequest{Model: "gpt-4o", Stream: true, InputTokens: 2}, nil)
			if flow.attempt.ResourceResult() != tc.result || res.statusCode != 200 {
				t.Fatalf("resource result: %v / %+v", flow.attempt.ResourceResult(), res)
			}
			if tc.result == metric.ResourceFailure && res.usage.RequestStatus != 2 {
				t.Fatalf("invalid stream was settled as successful: %+v", res.usage)
			}
			if !tc.writeFailure && writer.Body.String() != tc.wire {
				t.Fatalf("raw bytes changed: %q", writer.Body.String())
			}
			flow.span.EndAttempt(flow.attempt, metric.AttemptUncertain, res.statusCode)
			// Fixture setup can cross a minute boundary. Locate the observed bucket.
			batches := metric.ClosedProductionMinutes(time.Now().Add(2 * time.Minute))
			if len(batches) == 0 {
				t.Fatal("missing production minutes")
			}
			b := batches[0]
			entries := 0
			for _, batch := range batches {
				entries += len(batch.Entries)
				if len(batch.Entries) > 0 {
					b = batch
				}
			}
			if tc.result == metric.ResourceCancelled {
				if entries != 0 {
					t.Fatal("client failure entered provider population")
				}
				return
			}
			if entries != 1 || len(b.Entries) != 1 {
				t.Fatalf("missing entry: %+v", b)
			}
			e := b.Entries[0]
			h := e.Health
			if e.Counts.N != 1 || h.RequestModes.Stream != 1 || h.FirstToken != tc.first || h.FirstTokenMissing != tc.missing || h.TimingUnknown != tc.unknown || h.StreamInterrupted != tc.interrupted || h.HTTP5xx != 0 {
				t.Fatalf("incorrect stream health: %+v", h)
			}
			if (e.Counts.S == 1) != (tc.result == metric.ResourceSuccess) {
				t.Fatalf("incorrect outcome: %+v", e.Counts)
			}
			if err := h.ValidateRequestModes(e.Counts); err != nil {
				t.Fatal(err)
			}
			if tc.first == 1 && tc.result == metric.ResourceSuccess {
				if h.TTFTCount != 1 || b.Attempts[0].InputTokens != 15 || b.Attempts[0].FirstContentMS <= 0 {
					t.Fatalf("missing usage or timing: %+v", b.Attempts)
				}
			}
			if res.usage.UsageSource == "estimated" && b.Attempts[0].InputTokens != 0 {
				t.Fatal("estimated usage entered provider evidence")
			}
		})
	}
}
