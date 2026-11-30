package metric

import (
	"testing"
	"time"
)

func TestFirstContentTimeNeverUsesHeaders(t *testing.T) {
	start := time.Now().Add(-time.Second)
	a := &AttemptSpan{start: start, sentAt: start.Add(100 * time.Millisecond)}
	a.RecordHeaders("fixture")
	if _, known := a.FirstContentTime(); known {
		t.Fatal("headers are not content")
	}
	expected := start.Add(200 * time.Millisecond)
	a.RecordFirstContentAt(expected)
	a.RecordFirstContentAt(expected.Add(time.Second))
	actual, known := a.FirstContentTime()
	if !known || !actual.Equal(expected) {
		t.Fatalf("lost first content: %v %t", actual, known)
	}
	b := &AttemptSpan{start: start}
	b.MarkContentTimingUnknown()
	b.RecordFirstToken()
	if _, known := b.FirstContentTime(); known {
		t.Fatal("unknown content timing must remain unknown")
	}
}
