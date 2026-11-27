package channel

import (
	"errors"
	"io"
	"strings"
	"testing"
	"testing/iotest"
)

func TestRawSSEPreservesFramingAcrossReads(t *testing.T) {
	wire := ": heartbeat\r\nid: 9007199254740993\r\nretry: 123\r\nevent: custom\r\ndata: {\"large\":9007199254740993,\r\ndata: \"text\":\"ok\"}\r\n\r\n: tail\n\ndata: final"
	r := NewRawSSEReader(iotest.OneByteReader(strings.NewReader(wire)), len(wire), len(wire))
	var raw strings.Builder
	var data []string
	for {
		frame, err := r.Next()
		raw.Write(frame.Raw)
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if frame.Data != nil {
			data = append(data, string(frame.Data))
		}
	}
	if raw.String() != wire || len(data) != 2 || data[0] != "{\"large\":9007199254740993,\n\"text\":\"ok\"}" || data[1] != "final" {
		t.Fatalf("framing changed: %q / %q", raw.String(), data)
	}
}

func TestRawSSEHeartbeatDoesNotWaitForData(t *testing.T) {
	r := NewRawSSEReader(io.MultiReader(strings.NewReader(": heartbeat\n"), iotest.ErrReader(io.ErrUnexpectedEOF)), 100, 100)
	frame, err := r.Next()
	if err != nil || string(frame.Raw) != ": heartbeat\n" || frame.Data != nil {
		t.Fatalf("heartbeat was buffered: %+v %v", frame, err)
	}
	_, err = r.Next()
	if !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatal(err)
	}
}

func TestRawSSELimitsAndPartialErrors(t *testing.T) {
	for _, limits := range [][2]int{{10, 100000}, {100000, 10}} {
		r := NewRawSSEReader(strings.NewReader("data: "+strings.Repeat("x", 10000)), limits[0], limits[1])
		if _, err := r.Next(); !errors.Is(err, ErrSSELimit) {
			t.Fatalf("limit not enforced: %v", err)
		}
	}
	r := NewRawSSEReader(io.MultiReader(strings.NewReader("data: partial"), iotest.ErrReader(io.ErrUnexpectedEOF)), 100, 100)
	frame, err := r.Next()
	if !errors.Is(err, io.ErrUnexpectedEOF) || string(frame.Raw) != "data: partial" || frame.Data != nil {
		t.Fatalf("partial frame treated as complete: %+v %v", frame, err)
	}
}
