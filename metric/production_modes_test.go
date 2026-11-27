package metric

import (
	"encoding/json"
	"testing"
	"time"
)

func TestProductionRequestModesUseConfirmedPopulation(t *testing.T) {
	Reset()
	t.Cleanup(Reset)
	now := time.Now().Truncate(time.Minute)
	StartProduction(now.Add(-time.Minute))
	for _, tc := range []struct {
		stream, first, sent bool
		outcome             AttemptClass
		status              int
		input               int64
	}{
		{false, true, true, AttemptSuccess, 200, 10},
		{false, false, true, AttemptSuccess, 200, 0},
		{false, false, true, AttemptClientError, 429, 0},
		{true, true, true, AttemptSuccess, 200, 3000},
		{true, false, true, AttemptUpstreamError, 500, 0},
		{true, true, true, AttemptUpstreamError, 502, 10},
		{false, false, true, AttemptClientError, 400, 0},
		{true, false, true, AttemptUncertain, 0, 0},
		{false, false, false, AttemptUpstreamError, 500, 0},
	} {
		s := BeginRequest(RequestMeta{Model: "mixed", Stream: tc.stream})
		a := s.BeginAttempt(1)
		a.SetRouteMetadata(AttemptMetadata{Generation: "g"})
		if tc.sent {
			a.MarkSent()
		}
		if tc.first {
			a.RecordFirstToken()
		}
		a.RecordUsage(tc.input, 1)
		if tc.stream && tc.outcome == AttemptUpstreamError {
			s.MarkStreamInterrupted()
		}
		s.EndAttempt(a, tc.outcome, tc.status)
		s.EndAttempt(a, tc.outcome, tc.status)
		s.EndRequest(tc.status)
	}
	b := ClosedProductionMinutes(now.Add(time.Minute))[1]
	if len(b.Entries) != 1 || len(b.Attempts) != 9 {
		t.Fatalf("unexpected population: %+v", b)
	}
	e := b.Entries[0]
	want := ProductionRequestModes{Schema: 1, Stream: 3, Nonstream: 3, FirstToken: 2, FirstTokenMissing: 1, StreamInterrupted: 1}
	if e.Counts != (ProductionCounts{N: 6, S: 3, F: 3}) || e.Health.RequestModes == nil || *e.Health.RequestModes != want {
		t.Fatalf("incorrect modes: counts=%+v health=%+v", e.Counts, e.Health)
	}
	if err := e.Health.ValidateRequestModes(e.Counts); err != nil {
		t.Fatal(err)
	}
	if e.Health.TTFTCount != 0 || e.Health.TimingUnknown != 0 || e.Health.FirstToken != 2 || e.Health.FirstTokenMissing != 1 || e.Health.StreamInterrupted != 1 {
		t.Fatalf("ineligible samples entered streaming health: %+v", e.Health)
	}
	for _, a := range b.Attempts {
		if !a.Stream && a.FirstContentMS != 0 {
			t.Fatal("nonstream attempt has streaming timing")
		}
	}
}

func TestProductionRequestModesRejectIncompleteEvidence(t *testing.T) {
	valid := ProductionRequestModes{Schema: 1, Nonstream: 3}
	raw, err := json.Marshal(valid)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	for key := range fields {
		t.Run(key, func(t *testing.T) {
			for _, value := range []json.RawMessage{nil, []byte("null")} {
				copyFields := map[string]json.RawMessage{}
				for k, v := range fields {
					copyFields[k] = v
				}
				if value == nil {
					delete(copyFields, key)
				} else {
					copyFields[key] = value
				}
				data, _ := json.Marshal(copyFields)
				var decoded ProductionRequestModes
				if json.Unmarshal(data, &decoded) == nil {
					t.Fatal("partial mode evidence accepted")
				}
			}
		})
	}
	for _, invalid := range []ProductionRequestModes{
		{Schema: 2, Nonstream: 3},
		{Schema: 1, Nonstream: 2},
		{Schema: 1, Nonstream: 4, Stream: -1},
		{Schema: 1, Nonstream: 3, FirstToken: 1},
		{Schema: 1, Stream: 3, FirstToken: 1, FirstTokenMissing: 1},
		{Schema: 1, Stream: 3, FirstTokenMissing: 3, StreamInterrupted: 1},
	} {
		if invalid.Validate(3) == nil {
			t.Fatalf("invalid evidence accepted: %+v", invalid)
		}
	}
	var legacy ProductionHealth
	if err := json.Unmarshal([]byte(`{"n":3,"timing_unknown":3}`), &legacy); err != nil {
		t.Fatal(err)
	}
	if legacy.RequestModes != nil {
		t.Fatal("legacy evidence gained an inferred mode")
	}
}
