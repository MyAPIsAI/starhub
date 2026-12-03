package model

import (
	"context"
	"time"

	"gorm.io/gorm"
)

type RoutingFailureDeliveryStatus struct {
	Enabled                 bool   `json:"enabled"`
	State                   string `json:"state"`
	Pending                 int64  `json:"pending"`
	Failed                  int64  `json:"failed"`
	OldestPendingAt         int64  `json:"oldest_pending_at"`
	OldestPendingAgeSeconds int64  `json:"oldest_pending_age_seconds"`
	LastDeliveredAt         int64  `json:"last_delivered_at"`
	HeadAttempts            int    `json:"head_attempts"`
	HeadLastError           string `json:"head_last_error"`
	NextAttemptAt           int64  `json:"next_attempt_at"`
}

func PendingRoutingFailureEvents(db *gorm.DB) *gorm.DB {
	return db.Model(&ResourceEventOutbox{}).Where("delivered_at = 0 AND stream_sequence > 0").Order("stream_started_at, stream_sequence, id")
}

func ReadRoutingFailureDelivery(ctx context.Context, now time.Time) (RoutingFailureDeliveryStatus, error) {
	status := RoutingFailureDeliveryStatus{Enabled: RoutingFailureStreamEnabled(), State: "idle"}
	var totals struct{ Pending, Failed, OldestPendingAt, LastDeliveredAt int64 }
	err := DB.WithContext(ctx).Model(&ResourceEventOutbox{}).Where("stream_sequence > 0").Select(`
		COALESCE(SUM(CASE WHEN delivered_at=0 THEN 1 ELSE 0 END),0) AS pending,
		COALESCE(SUM(CASE WHEN delivered_at=0 AND attempts>0 AND last_error<>'' THEN 1 ELSE 0 END),0) AS failed,
		COALESCE(MIN(CASE WHEN delivered_at=0 THEN created_at END),0) AS oldest_pending_at,
		COALESCE(MAX(delivered_at),0) AS last_delivered_at`).Scan(&totals).Error
	if err != nil {
		return status, err
	}
	status.Pending, status.Failed = totals.Pending, totals.Failed
	status.OldestPendingAt, status.LastDeliveredAt = totals.OldestPendingAt, totals.LastDeliveredAt
	if status.Pending > 0 {
		status.OldestPendingAgeSeconds = max(0, now.Unix()-status.OldestPendingAt)
		var head ResourceEventOutbox
		if err := PendingRoutingFailureEvents(DB.WithContext(ctx)).Select("attempts", "last_error", "next_attempt_at").Limit(1).Find(&head).Error; err != nil {
			return status, err
		}
		status.HeadAttempts, status.HeadLastError, status.NextAttemptAt = head.Attempts, head.LastError, head.NextAttemptAt
		status.State = "pending"
		if status.Failed > 0 || status.OldestPendingAgeSeconds > 300 {
			status.State = "degraded"
		}
	}
	if !status.Enabled {
		status.State = "paused"
	}
	return status, nil
}
