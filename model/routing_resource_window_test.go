package model

import (
	"testing"
	"time"
)

func TestRoutingResourceWindowUsesExactTraceIdentityAndMissingEvidence(t *testing.T) {
	newTestDB(t)
	now := time.Unix(1000, 0)
	a := RoutingTraceAttempt{ResourceID: "r1", Sent: true, StartedAt: 999000, EndedAt: 999050, Outcome: "success"}
	b := a
	b.ResourceID = "r2"
	b.Outcome = "failed"
	for _, l := range []Log{{CreatedAt: 1000, RequestObserved: true, UpstreamAttempts: 2, RoutingEvidence: EncodeRoutingTrace([]RoutingTraceAttempt{a, b})}, {CreatedAt: 999, RequestObserved: true, UpstreamAttempts: 1}, {CreatedAt: 700, RequestObserved: true, UpstreamAttempts: 1, RoutingEvidence: EncodeRoutingTrace([]RoutingTraceAttempt{a})}} {
		if err := DB.Create(&l).Error; err != nil {
			t.Fatal(err)
		}
	}
	w, err := ReadRoutingResourceWindow(t.Context(), now)
	if err != nil {
		t.Fatal(err)
	}
	if w.Complete || w.Unattributed != 1 || len(w.Rows) != 2 || w.Rows[0].Attempts != 1 || w.Rows[0].Success != 1 || w.Rows[0].DurationSumMS != 50 || w.Rows[1].Success != 0 {
		t.Fatalf("bad window: %+v", w)
	}
}
