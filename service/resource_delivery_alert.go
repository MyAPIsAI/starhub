package service

import (
	"context"
	"fmt"
	"sync"
	"time"

	"starhub/model"
)

var routingDeliveryAlerts struct {
	sync.Mutex
	nextCheck  time.Time
	lastReason string
	lastAlert  time.Time
}

func routingDeliveryAlertReason(status model.RoutingFailureDeliveryStatus, err error) string {
	if err != nil {
		return "storage_unavailable"
	}
	if !status.Enabled {
		return ""
	}
	if status.Failed > 0 {
		return "delivery_failed"
	}
	if status.OldestPendingAgeSeconds > 300 {
		return "delivery_backlog"
	}
	return ""
}

// Polling an API never emits a webhook. Only the worker checks and throttles it.
func checkRoutingFailureDeliveryAlerts(ctx context.Context, now time.Time) {
	routingDeliveryAlerts.Lock()
	if now.Before(routingDeliveryAlerts.nextCheck) {
		routingDeliveryAlerts.Unlock()
		return
	}
	routingDeliveryAlerts.nextCheck = now.Add(30 * time.Second)
	routingDeliveryAlerts.Unlock()
	readCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	status, err := model.ReadRoutingFailureDelivery(readCtx, now)
	cancel()
	if ctx.Err() != nil {
		return
	}
	reason := routingDeliveryAlertReason(status, err)
	routingDeliveryAlerts.Lock()
	previous := routingDeliveryAlerts.lastReason
	alert := reason != "" && (reason != previous || now.Sub(routingDeliveryAlerts.lastAlert) >= 5*time.Minute)
	recovered := reason == "" && previous != "" && err == nil && status.Enabled
	routingDeliveryAlerts.lastReason = reason
	if alert || recovered {
		routingDeliveryAlerts.lastAlert = now
	}
	routingDeliveryAlerts.Unlock()
	if alert {
		deliverAlert(AlertEvent{Type: "routing_failure_delivery", Severity: "warning", Message: fmt.Sprintf("%s: pending=%d oldest_age_seconds=%d", reason, status.Pending, status.OldestPendingAgeSeconds), Timestamp: now.Unix()})
	} else if recovered {
		deliverAlert(AlertEvent{Type: "routing_failure_delivery_recovered", Severity: "info", Message: "Routing failure event delivery recovered", Timestamp: now.Unix()})
	}
}
