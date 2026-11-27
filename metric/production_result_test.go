package metric

import (
	"testing"
	"time"
)

func TestProductionResourceResultIndependentOfRelayOutcome(t *testing.T) {
	Reset()
	t.Cleanup(Reset)
	now := time.Now().Truncate(time.Minute)
	StartProduction(now.Add(-time.Minute))
	for i := 0; i < 1000; i++ {
		s := BeginRequest(RequestMeta{Model: "responses"})
		a := s.BeginAttempt(1)
		a.SetRouteMetadata(AttemptMetadata{Generation: "g"})
		a.MarkSent()
		if i < 300 {
			a.RecordResourceResult(ResourceSuccess)
			// A later billing failure must not replace a confirmed success.
			a.RecordResourceResult(ResourceLocalError)
			s.EndAttempt(a, AttemptUpstreamError, 200)
		} else {
			a.RecordResourceResult(ResourceFailure)
			s.EndAttempt(a, AttemptClientError, 200)
		}
		s.EndAttempt(a, AttemptSuccess, 200)
		s.EndRequest(200)
	}
	b := ClosedProductionMinutes(now.Add(time.Minute))[1]
	if b.ClassificationVersion != ProductionClassificationVersion || len(b.Entries) != 1 || b.Entries[0].Counts != (ProductionCounts{N: 1000, S: 300, F: 700}) || b.Entries[0].Health.HTTP5xx != 0 || b.Entries[0].Health.RequestModes.Nonstream != 1000 {
		t.Fatalf("resource population mismatch: %+v", b.Entries)
	}
	var successes, failures int
	for _, a := range b.Attempts {
		if a.Outcome == "success" {
			successes++
		} else if a.Outcome == "failure" {
			failures++
		}
	}
	if successes != 300 || failures != 700 {
		t.Fatalf("journal differs: %d/%d", successes, failures)
	}
}

func TestProductionExplicitExcludedResults(t *testing.T) {
	for _, result := range []ResourceResult{ResourceCustomerError, ResourceCancelled, ResourceUnknown, ResourceLocalError} {
		a := &AttemptSpan{sent: true, outcome: AttemptSuccess, statusCode: 200}
		a.RecordResourceResult(result)
		if _, included := a.productionOutcome(); included {
			t.Fatalf("excluded result entered population: %v", result)
		}
		a.sent = false
		if outcome, included := a.productionOutcome(); outcome != "unsent" || included {
			t.Fatal("unsent result was included")
		}
	}
}
