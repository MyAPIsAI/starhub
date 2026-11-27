package metric

import (
	"testing"
	"time"
)

func TestProductionContentObservation(t *testing.T) {
	Reset()
	t.Cleanup(Reset)
	now := time.Now().Truncate(time.Minute)
	StartProduction(now.Add(-time.Minute))
	for i := 0; i < 3; i++ {
		s := BeginRequest(RequestMeta{Model: "responses", Stream: true})
		a := s.BeginAttempt(1)
		a.SetRouteMetadata(AttemptMetadata{Generation: "g"})
		a.MarkSent()
		a.start = a.sentAt.Add(-time.Hour)
		if i == 1 {
			a.MarkContentTimingUnknown()
		}
		if i != 2 {
			a.RecordFirstContentAt(a.sentAt.Add(25 * time.Millisecond))
			a.RecordFirstContentAt(a.sentAt.Add(time.Second))
		}
		a.RecordUsage(20, 3)
		a.RecordResourceResult(ResourceSuccess)
		s.EndAttempt(a, AttemptSuccess, 200)
		s.EndRequest(200)
	}
	b := ClosedProductionMinutes(now.Add(time.Minute))[1]
	h := b.Entries[0].Health
	if h.FirstToken != 1 || h.FirstTokenMissing != 1 || h.TimingUnknown != 1 || h.TTFTCount != 1 || h.TTFTSum != 25 {
		t.Fatalf("incorrect timing population: %+v", h)
	}
	if err := h.ValidateRequestModes(b.Entries[0].Counts); err != nil {
		t.Fatal(err)
	}
	var timed int
	for _, a := range b.Attempts {
		if a.FirstContentMS == 25 {
			timed++
		} else if a.FirstContentMS != 0 {
			t.Fatalf("incorrect journal timing: %+v", b.Attempts)
		}
	}
	if timed != 1 {
		t.Fatalf("incorrect timed journal count: %d", timed)
	}
	rows := PlatformMetricRows(true, false, 0, time.Now().Unix())
	if len(rows) != 1 || rows[0].FirstTokenMissingCount != 1 {
		t.Fatalf("unknown content was reported as missing: %+v", rows)
	}
}

func TestFirstContentWithinSameClockTick(t *testing.T) {
	a := &AttemptSpan{}
	a.MarkSent()
	a.RecordFirstContentAt(a.sentAt)
	if !a.hasFirstToken || a.FirstContentLatency(true) <= 0 {
		t.Fatal("same-tick content was lost")
	}
}
