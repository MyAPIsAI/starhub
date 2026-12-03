package service

import (
	"errors"
	"testing"

	"starhub/model"
)

func TestRoutingFailureDeliveryAlerts(t *testing.T) {
	for _, tc := range []struct {
		status model.RoutingFailureDeliveryStatus
		err    error
		want   string
	}{
		{model.RoutingFailureDeliveryStatus{Enabled: true}, nil, ""},
		{model.RoutingFailureDeliveryStatus{Enabled: true, Failed: 1}, nil, "delivery_failed"},
		{model.RoutingFailureDeliveryStatus{Enabled: true, OldestPendingAgeSeconds: 301}, nil, "delivery_backlog"},
		{model.RoutingFailureDeliveryStatus{Enabled: false, Failed: 1, OldestPendingAgeSeconds: 900}, nil, ""},
		{model.RoutingFailureDeliveryStatus{Enabled: true}, errors.New("storage failed"), "storage_unavailable"},
	} {
		if got := routingDeliveryAlertReason(tc.status, tc.err); got != tc.want {
			t.Fatal(got, tc.want)
		}
	}
}
