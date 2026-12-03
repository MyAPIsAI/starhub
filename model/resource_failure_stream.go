package model

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"sync"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

type ResourceFailureStream struct {
	ID        int `gorm:"primaryKey"`
	StreamID  string
	Sequence  int64
	StartedAt int64
}

var failureStreamState struct {
	sync.Mutex
	rotate   bool
	inflight map[string]time.Time
	pending  map[string]pendingRoutingFailure
}

type pendingRoutingFailure struct {
	terminal map[string]any
	endedAt  time.Time
}

// Keep existing custom deployments compatible; paired Compose deployments set
// an explicit flag that must agree with the receiver's detection contract.
func RoutingFailureStreamEnabled() bool {
	flag := os.Getenv("ROUTING_HARD_FAILURE_STREAM_ENABLED")
	return os.Getenv("RESOURCE_CATALOG_NOTIFY_URL") != "" && (flag == "" || flag == "1")
}

func BeginRoutingAttempt(attempt *RoutingAttempt) {
	if attempt == nil {
		return
	}
	failureStreamState.Lock()
	defer failureStreamState.Unlock()
	if failureStreamState.inflight == nil {
		failureStreamState.inflight = map[string]time.Time{}
	}
	attempt.AttemptID = uuid.NewString()
	attempt.StartedAt = time.Now()
	if RoutingFailureStreamEnabled() {
		failureStreamState.inflight[attempt.AttemptID] = attempt.StartedAt
	}
}

func EndRoutingAttempt(attempt *RoutingAttempt, requestID, class string, status int, now time.Time) error {
	if attempt == nil || attempt.AttemptID == "" {
		return nil
	}
	failureStreamState.Lock()
	defer failureStreamState.Unlock()
	if !RoutingFailureStreamEnabled() {
		delete(failureStreamState.inflight, attempt.AttemptID)
		delete(failureStreamState.pending, attempt.AttemptID)
		return nil
	}
	if requestID == "" {
		requestID = attempt.AttemptID
	}
	item := attempt.Item
	generation := ""
	epoch := int64(0)
	if item.Protection != nil {
		generation = item.Protection.EndpointGeneration
		epoch = item.Protection.RecoveryEpoch
	}
	terminal := map[string]any{"attempt_id": attempt.AttemptID, "request_id": requestID, "resource_key": RoutingResourceKey(item), "endpoint_generation": generation, "recovery_epoch": epoch, "policy_fingerprint": item.PolicyFingerprint, "scope": "channel_model", "sent": attempt.Sent, "raw_status": status, "class": class, "started_at": attempt.StartedAt.UnixMilli(), "ended_at": now.UnixMilli()}
	terminal["snapshot_version"] = attempt.SnapshotVersion
	terminal["snapshot_checksum"] = attempt.SnapshotChecksum
	if failureStreamState.pending == nil {
		failureStreamState.pending = map[string]pendingRoutingFailure{}
	}
	if _, exists := failureStreamState.pending[attempt.AttemptID]; !exists {
		failureStreamState.pending[attempt.AttemptID] = pendingRoutingFailure{terminal: terminal, endedAt: now}
	}
	return flushRoutingFailure(attempt.AttemptID)
}

// Keep a failed terminal fenced until its complete transaction can be retried.
// Restart rotates the stream instead of claiming completeness for lost memory.
func flushRoutingFailure(id string) error {
	pending := failureStreamState.pending[id]
	if err := enqueueFailurePacket(pending.terminal, id, 0, pending.endedAt); err != nil {
		return err
	}
	delete(failureStreamState.pending, id)
	delete(failureStreamState.inflight, id)
	return nil
}

// A watermark never advances past an unfinished attempt. The stream sequence
// and outbox write commit together, so transport retries cannot create gaps.
func QueueRoutingWatermark(now time.Time) error {
	if !RoutingFailureStreamEnabled() {
		return nil
	}
	failureStreamState.Lock()
	defer failureStreamState.Unlock()
	ids := make([]string, 0, len(failureStreamState.pending))
	for id := range failureStreamState.pending {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		if err := flushRoutingFailure(id); err != nil {
			return err
		}
	}
	watermark := now.UnixMilli()
	for _, start := range failureStreamState.inflight {
		watermark = min(watermark, start.UnixMilli()-1)
	}
	return enqueueFailurePacket(nil, uuid.NewString(), watermark, now)
}

func enqueueFailurePacket(terminal map[string]any, attemptID string, watermark int64, now time.Time) error {
	source := os.Getenv("ROUTING_PROTECTION_SOURCE")
	if source == "" {
		source = "talen"
	}
	node := os.Getenv("NODE_NAME")
	id := fmt.Sprintf("hf:%x", sha256.Sum256([]byte(source+"\n"+attemptID)))[:63]
	err := productionTransaction(DB, func(tx *gorm.DB) error {
		if err := lockRoutingWriter(tx); err != nil {
			return err
		}
		var existing ResourceEventOutbox
		if err := tx.First(&existing, "id = ?", id).Error; err == nil {
			return nil
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		stream := ResourceFailureStream{ID: 1, StreamID: uuid.NewString(), StartedAt: now.UnixMilli()}
		if err := tx.Where("id = 1").FirstOrCreate(&stream).Error; err != nil {
			return err
		}
		if failureStreamState.rotate {
			stream.StreamID = uuid.NewString()
			stream.Sequence = 0
			stream.StartedAt = max(now.UnixMilli(), stream.StartedAt+1)
		}
		stream.Sequence++
		packet := map[string]any{"schema": 1, "source": source, "node": node, "stream_id": stream.StreamID, "sequence": stream.Sequence, "stream_started_at": stream.StartedAt, "watermark": watermark}
		if terminal != nil {
			packet["terminal"] = terminal
		}
		event := map[string]any{"schema": 1, "event_id": id, "source": source, "instance_id": node, "instance_boot_id": routingBootID, "cause": "hard_failure_stream", "observed_at": now.Unix(), "hard_failure": packet}
		raw, err := json.Marshal(event)
		if err != nil {
			return err
		}
		if err := tx.Create(&ResourceEventOutbox{ID: id, Path: "/internal/routing/hard-failure-events", Payload: string(raw), CreatedAt: now.Unix(), StreamStartedAt: stream.StartedAt, StreamSequence: stream.Sequence}).Error; err != nil {
			return err
		}
		return tx.Save(&stream).Error
	})
	if err == nil {
		failureStreamState.rotate = false
	}
	return err
}

func ResetRoutingFailureStream() {
	failureStreamState.Lock()
	defer failureStreamState.Unlock()
	// A restart cannot attest to terminals from requests interrupted by the crash.
	failureStreamState.rotate = true
	failureStreamState.inflight = map[string]time.Time{}
	failureStreamState.pending = map[string]pendingRoutingFailure{}
}
