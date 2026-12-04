package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
	"starhub/metric"
)

func TestResponsesProductionTerminalResults(t *testing.T) {
	for _, stream := range []bool{false, true} {
		for _, tc := range []struct {
			name, body string
			want       metric.ProductionCounts
		}{
			{"completed", `{"id":"r","status":"completed","output":[]}`, metric.ProductionCounts{N: 1, S: 1}},
			{"failed", `{"id":"r","status":"failed","error":{"code":"server_error"},"usage":{"input_tokens":3,"output_tokens":1}}`, metric.ProductionCounts{N: 1, F: 1}},
			{"failed without usage", `{"id":"r","status":"failed"}`, metric.ProductionCounts{N: 1, F: 1}},
			{"numeric provider error", `{"id":"r","status":"failed","error":{"code":500}}`, metric.ProductionCounts{N: 1, F: 1}},
			{"opaque provider error", `{"id":"r","status":"failed","error":"provider failure"}`, metric.ProductionCounts{N: 1, F: 1}},
			{"customer error", `{"id":"r","status":"failed","error":{"code":"invalid_prompt"}}`, metric.ProductionCounts{}},
			{"cancelled", `{"id":"r","status":"cancelled"}`, metric.ProductionCounts{}},
			{"length", `{"id":"r","status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}`, metric.ProductionCounts{N: 1, S: 1}},
			{"unknown incomplete", `{"id":"r","status":"incomplete","incomplete_details":{"reason":"unknown"}}`, metric.ProductionCounts{}},
		} {
			t.Run(fmt.Sprintf("%t/%s", stream, tc.name), func(t *testing.T) {
				newTestDB(t)
				metric.Reset()
				t.Cleanup(metric.Reset)
				now := time.Now().Truncate(time.Minute)
				metric.StartProduction(now.Add(-time.Minute))
				wire := tc.body
				if stream {
					var response responseAccounting
					if err := json.Unmarshal([]byte(tc.body), &response); err != nil {
						t.Fatal(err)
					}
					wire = fmt.Sprintf("data: {\"type\":\"response.%s\",\"response\":%s}\n\n", response.Status, tc.body)
				}
				var calls atomic.Int32
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					calls.Add(1)
					if stream {
						w.Header().Set("Content-Type", "text/event-stream")
					} else {
						w.Header().Set("Content-Type", "application/json")
					}
					fmt.Fprint(w, wire)
				}))
				defer upstream.Close()
				responsesTestChannel(t, upstream.URL, 1)
				responsesTestChannel(t, upstream.URL, 1)
				user := newUser(t, "production-responses", common.RoleUser, 10000000)
				token := mustToken(t, user.ID, 1000000)
				rec := httptest.NewRecorder()
				responsesTestHandler().ServeHTTP(rec, responsesTestRequest(token.PlaintextKey(), fmt.Sprintf(`{"model":"gpt-4o","input":"hello","stream":%t,"max_output_tokens":16}`, stream)))
				if rec.Code != 200 || rec.Body.String() != wire || calls.Load() != 1 {
					t.Fatalf("delivery or retry changed: %d calls=%d %s", rec.Code, calls.Load(), rec.Body)
				}
				// Setup can cross a minute boundary; seal through actual completion.
				batches := metric.ClosedProductionMinutes(time.Now().Add(time.Minute))
				var b metric.ProductionMinute
				attempts := 0
				for _, frame := range batches {
					attempts += len(frame.Attempts)
					if len(frame.Attempts) > 0 {
						b = frame
					}
				}
				if attempts != 1 || len(b.Attempts) != 1 || b.Attempts[0].Status != 200 {
					t.Fatalf("incorrect journal: %+v", b.Attempts)
				}
				if tc.want.N == 0 {
					if len(b.Entries) != 0 {
						t.Fatalf("excluded outcome counted: %+v", b.Entries)
					}
				} else if len(b.Entries) != 1 || b.Entries[0].Counts != tc.want || b.Entries[0].Health.HTTP5xx != 0 || b.Entries[0].Health.N != tc.want.N {
					t.Fatalf("incorrect production counts: %+v", b.Entries)
				}
			})
		}
	}
}
