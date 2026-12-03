package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

type failureStreamBusyError struct{}

func (failureStreamBusyError) Error() string { return "injected SQLite busy snapshot" }
func (failureStreamBusyError) Code() int     { return 517 }

func TestFailureStreamRetriesRolledBackPacketWithoutSequenceGaps(t *testing.T) {
	newTestDB(t)
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", "http://resource.invalid")
	t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", "1")
	attempts := 0
	name := "test:failure_stream_busy"
	if err := DB.Callback().Create().Before("gorm:create").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table == "resource_event_outboxes" {
			attempts++
			if attempts < 3 {
				tx.AddError(fmt.Errorf("wrapped: %w", failureStreamBusyError{}))
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { DB.Callback().Create().Remove(name) })
	if err := QueueRoutingWatermark(time.Now()); err != nil {
		t.Fatal(err)
	}
	var rows []ResourceEventOutbox
	if err := DB.Find(&rows).Error; err != nil || len(rows) != 1 || rows[0].StreamSequence != 1 || attempts != 3 {
		t.Fatalf("retry left partial packets: attempts=%d rows=%+v err=%v", attempts, rows, err)
	}
	var stream ResourceFailureStream
	if err := DB.First(&stream, 1).Error; err != nil || stream.Sequence != 1 {
		t.Fatal(stream, err)
	}
}

func TestFailureStreamRetriesTerminalBeforeAdvancingWatermark(t *testing.T) {
	newTestDB(t)
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", "http://resource.invalid")
	t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", "1")
	a := &RoutingAttempt{}
	BeginRoutingAttempt(a)
	name := "test:failure_stream_unavailable"
	if err := DB.Callback().Create().Before("gorm:create").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table == "resource_event_outboxes" {
			tx.AddError(errors.New("injected storage failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer DB.Callback().Create().Remove(name)
	if err := EndRoutingAttempt(a, "original-request", "upstream_failure", 500, time.Now()); err == nil {
		t.Fatal("missing failure")
	}
	if err := QueueRoutingWatermark(time.Now()); err == nil {
		t.Fatal("watermark advanced over missing terminal")
	}
	DB.Callback().Create().Remove(name)
	if err := QueueRoutingWatermark(time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := EndRoutingAttempt(a, "original-request", "upstream_failure", 500, time.Now()); err != nil {
		t.Fatal(err)
	}
	var rows []ResourceEventOutbox
	if err := DB.Order("stream_sequence").Find(&rows).Error; err != nil || len(rows) != 2 {
		t.Fatal(rows, err)
	}
	var first, last struct {
		HardFailure struct {
			Watermark int64 `json:"watermark"`
			Terminal  *struct {
				RequestID string `json:"request_id"`
			} `json:"terminal"`
		} `json:"hard_failure"`
	}
	if err := json.Unmarshal([]byte(rows[0].Payload), &first); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(rows[1].Payload), &last); err != nil {
		t.Fatal(err)
	}
	if first.HardFailure.Terminal == nil || first.HardFailure.Terminal.RequestID != "original-request" || last.HardFailure.Terminal != nil || last.HardFailure.Watermark == 0 || rows[1].StreamSequence != 2 {
		t.Fatal("terminal identity or sequence was lost", rows)
	}
}

func TestFailureStreamConcurrentBackgroundWrites(t *testing.T) {
	newTestDB(t)
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", "http://resource.invalid")
	t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", "1")
	var wg sync.WaitGroup
	for worker := 0; worker < 3; worker++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 40; i++ {
				var err error
				if worker == 0 {
					err = QueueRoutingWatermark(time.Now())
				} else {
					err = DB.Transaction(func(tx *gorm.DB) error {
						return tx.Exec("UPDATE routing_snapshot_records SET received_at=received_at WHERE id=1").Error
					})
				}
				if err != nil {
					t.Errorf("worker %d: %v", worker, err)
					return
				}
			}
		}(worker)
	}
	wg.Wait()
	var rows []ResourceEventOutbox
	if err := DB.Order("stream_sequence").Find(&rows).Error; err != nil || len(rows) != 40 {
		t.Fatal(len(rows), err)
	}
	for i, row := range rows {
		if row.StreamSequence != int64(i+1) {
			t.Fatal("sequence gap", row)
		}
	}
}

func TestFailureStreamDisabledRetainsExistingOutbox(t *testing.T) {
	newTestDB(t)
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", "http://resource.invalid")
	t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", "1")
	if err := QueueRoutingWatermark(time.Now()); err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"unset", "", "0", "invalid"} {
		t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", value)
		if value == "unset" {
			if err := os.Unsetenv("ROUTING_HARD_FAILURE_STREAM_ENABLED"); err != nil {
				t.Fatal(err)
			}
		}
		a := &RoutingAttempt{}
		BeginRoutingAttempt(a)
		if a.AttemptID == "" {
			t.Fatal("diagnostic attempt ID missing")
		}
		if err := EndRoutingAttempt(a, "disabled-request", "success", 200, time.Now()); err != nil {
			t.Fatal(err)
		}
		if err := QueueRoutingWatermark(time.Now()); err != nil {
			t.Fatal(err)
		}
		var count int64
		if err := DB.Model(&ResourceEventOutbox{}).Count(&count).Error; err != nil || count != 1 {
			t.Fatal("disabled producer changed outbox", count, err)
		}
		if len(failureStreamState.inflight) != 0 || len(failureStreamState.pending) != 0 {
			t.Fatal("disabled producer retained attempts")
		}
	}
}

func TestFailureStreamFencesInflightAttemptsAndRestart(t *testing.T) {
	channels, _ := scoredFixture(t, 1)
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", "http://resource.invalid")
	t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", "1")
	t.Setenv("NODE_NAME", "gateway-test")
	ch, err := GetSatisfiedChannel("default", channels[0].Models)
	if err != nil {
		t.Fatal(err)
	}
	a := ch.RuntimeRoute
	BeginRoutingAttempt(a)
	a.Sent = true
	if err := QueueRoutingWatermark(time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := EndRoutingAttempt(a, "request-test", "upstream_unavailable", 503, time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := QueueRoutingWatermark(time.Now()); err != nil {
		t.Fatal(err)
	}
	var rows []ResourceEventOutbox
	if err := DB.Order("stream_started_at, stream_sequence").Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	if len(rows) != 3 {
		t.Fatalf("events: %d", len(rows))
	}
	for i, row := range rows {
		if row.StreamSequence != int64(i+1) {
			t.Fatalf("sequence: %+v", row)
		}
	}
	var first, terminal struct {
		HardFailure struct {
			Watermark int64 `json:"watermark"`
			Terminal  struct {
				AttemptID string `json:"attempt_id"`
				Sent      bool   `json:"sent"`
			} `json:"terminal"`
		} `json:"hard_failure"`
	}
	_ = json.Unmarshal([]byte(rows[0].Payload), &first)
	_ = json.Unmarshal([]byte(rows[1].Payload), &terminal)
	if first.HardFailure.Watermark >= a.StartedAt.UnixMilli() || terminal.HardFailure.Terminal.AttemptID != a.AttemptID || !terminal.HardFailure.Terminal.Sent {
		t.Fatal("invalid inflight fence or terminal identity")
	}
	ResetRoutingFailureStream()
	if err := QueueRoutingWatermark(time.Now()); err != nil {
		t.Fatal(err)
	}
	var restarted ResourceEventOutbox
	DB.Order("stream_started_at DESC, stream_sequence DESC").First(&restarted)
	if restarted.StreamStartedAt <= rows[2].StreamStartedAt || restarted.StreamSequence != 1 {
		t.Fatal("restart reused an incomplete stream")
	}
}
