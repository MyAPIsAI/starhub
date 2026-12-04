package service

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"starhub/model"
)

// DeliverProductionAttemptsOnce retries metadata-only batches independently of
// relay handling and minute sealing. Stable attempt IDs fence duplicate delivery.
var productionDeliveryMu sync.Mutex
var productionDeliveryWake = make(chan struct{}, 1)
var productionDeliveryConfirmed, productionDeliveryRetried atomic.Int64

func DeliverProductionAttemptsOnce(ctx context.Context) (err error) {
	if !productionDeliveryMu.TryLock() {
		return nil
	}
	defer productionDeliveryMu.Unlock()
	started := time.Now()
	processed := 0
	defer func() {
		if err != nil || processed > 0 {
			productionDeliveryHealth.finish(started, err)
		}
	}()
	deadline := time.Now().Add(time.Second)
	for batches := 0; batches < 64 && ctx.Err() == nil && time.Now().Before(deadline); batches++ {
		count, err := deliverProductionAttemptBatch(ctx)
		processed += count
		if err != nil {
			return err
		}
		if count == 0 {
			break
		}
	}
	return ctx.Err()
}

func deliverProductionAttemptBatch(ctx context.Context) (int, error) {
	rows, err := model.DueProductionAttempts(ctx, time.Now())
	if err != nil {
		return 0, err
	}
	if len(rows) == 0 {
		return 0, nil
	}
	items := []json.RawMessage{}
	selected := rows[:0]
	bytes := 1024
	quarantined := 0
	for _, row := range rows {
		payload, err := projectAttemptMetadataV1(row.Payload)
		if err != nil {
			if e := model.QuarantineProductionAttempts(ctx, []model.ProductionAttemptRecord{row}, "invalid metadata JSON", time.Now()); e != nil {
				return 0, e
			}
			quarantined++
			continue
		}
		if bytes+len(payload)+1 > 128<<10 {
			if len(selected) == 0 {
				if e := model.QuarantineProductionAttempts(ctx, []model.ProductionAttemptRecord{row}, "attempt metadata exceeds receiver byte budget", time.Now()); e != nil {
					return 0, e
				}
				quarantined++
				continue
			}
			break
		}
		bytes += len(payload) + 1
		items = append(items, payload)
		selected = append(selected, row)
	}
	rows = selected
	if len(rows) == 0 {
		if quarantined > 0 {
			return quarantined, model.ErrProductionQuarantine
		}
		return 0, nil
	}
	budget := 15
	diagnostic, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	n, err := deliverProductionSelection(diagnostic, rows, items, &budget)
	if quarantined > 0 {
		err = errors.Join(err, model.ErrProductionQuarantine)
	}
	return n + quarantined, err
}

func deliverProductionSelection(ctx context.Context, rows []model.ProductionAttemptRecord, items []json.RawMessage, budget *int) (int, error) {
	payload := map[string]any{"schema": 1, "source": resourceTelemetrySource(), "instance_id": os.Getenv("NODE_NAME"), "attempts": items}
	var ack struct {
		AcceptedIDs []string `json:"accepted_ids"`
	}
	var err error
	if *budget <= 0 || ctx.Err() != nil {
		err = errors.New("attempt metadata diagnostic budget exhausted")
	} else {
		(*budget)--
		err = postResource(ctx, "/internal/routing/attempt-metadata", payload, &ack)
	}
	var status resourceHTTPError
	var diagnostic *resourceDiagnosticError
	itemFailure := errors.As(err, &diagnostic) && strings.HasPrefix(diagnostic.Field, "attempts[")
	if errors.As(err, &status) && (status == 400 || status == 422) && itemFailure {
		if len(rows) > 1 {
			middle := len(rows) / 2
			left, leftErr := deliverProductionSelection(ctx, rows[:middle], items[:middle], budget)
			right, rightErr := deliverProductionSelection(ctx, rows[middle:], items[middle:], budget)
			return left + right, errors.Join(leftErr, rightErr)
		}
		receipt, cancel := context.WithTimeout(context.WithoutCancel(ctx), model.ProductionDatabaseTimeout())
		defer cancel()
		if e := model.QuarantineProductionAttempts(receipt, rows, err.Error(), time.Now()); e != nil {
			return 0, e
		}
		return len(rows), model.ErrProductionQuarantine
	}
	if err == nil {
		if len(ack.AcceptedIDs) != len(rows) {
			err = errors.New("attempt acknowledgement mismatch")
		} else {
			for i, row := range rows {
				if ack.AcceptedIDs[i] != row.ID {
					err = errors.New("attempt acknowledgement mismatch")
					break
				}
			}
		}
	}
	failure := ""
	if err != nil {
		failure = err.Error()
	}
	receipt, cancelReceipt := context.WithTimeout(context.WithoutCancel(ctx), model.ProductionDatabaseTimeout())
	defer cancelReceipt()
	if e := model.CompleteProductionDeliveryContext(receipt, rows, failure, time.Now()); e != nil {
		return 0, e
	}
	if err == nil {
		productionDeliveryConfirmed.Add(int64(len(rows)))
	} else {
		productionDeliveryRetried.Add(int64(len(rows)))
	}
	return len(rows), err
}

// The receiver's schema 1 is strict. Local routing traces and future collector
// extensions stay in the durable journal and cannot leak into that wire schema.
func projectAttemptMetadataV1(payload string) (json.RawMessage, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(payload), &fields); err != nil {
		return nil, err
	}
	projected := map[string]json.RawMessage{}
	for _, key := range []string{"attempt_id", "resource_key", "endpoint_generation", "protocol", "capability", "group", "affinity", "channel_id", "model", "started_at", "ended_at", "outcome", "status", "input_tokens", "output_tokens", "duration_ms", "first_content_ms", "stream", "retry"} {
		if value, ok := fields[key]; ok {
			projected[key] = value
		}
	}
	if raw, ok := fields["requested_capabilities"]; ok {
		var capabilities []string
		if err := json.Unmarshal(raw, &capabilities); err != nil {
			return nil, err
		}
		features := []string{}
		seen := map[string]bool{}
		for _, capability := range capabilities {
			if seen[capability] {
				continue
			}
			switch capability {
			case "text", "code", "vision", "reasoning", "image", "video", "audio", "embedding", "embeddings", "rerank", "function_call", "responses", "tts", "stt":
				features = append(features, capability)
				seen[capability] = true
			}
		}
		projected["requested_capabilities"], _ = json.Marshal(features)
	}
	return json.Marshal(projected)
}

func wakeProductionDelivery() {
	select {
	case productionDeliveryWake <- struct{}{}:
	default:
	}
}

func resourceTelemetrySource() string {
	if source := os.Getenv("ROUTING_PROTECTION_SOURCE"); source != "" {
		return source
	}
	return "talen"
}

func RunProductionAttemptDelivery(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-productionDeliveryWake:
		}
		if os.Getenv("RESOURCE_CATALOG_NOTIFY_URL") != "" {
			if err := DeliverProductionAttemptsOnce(ctx); err != nil {
				log.Printf("attempt metadata delivery failed: %v", err)
			}
		}
	}
}
