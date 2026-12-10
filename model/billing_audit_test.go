package model

import "testing"

func TestBillingAuditLimit(t *testing.T) {
	for _, tc := range []struct{ input, want int }{{-1, 1000}, {0, 1000}, {1, 1}, {9999, 9999}, {10000, 10000}, {15000, 10000}} {
		if got := BillingAuditLimit(tc.input); got != tc.want {
			t.Errorf("limit %d: got %d, want %d", tc.input, got, tc.want)
		}
	}
}
