package model

import (
	"context"
	"encoding/json"
	"sort"
	"time"
)

type RoutingResourceCount struct {
	ResourceID      string `json:"resource_id"`
	Attempts        int64  `json:"attempts"`
	Success         int64  `json:"success"`
	DurationSamples int64  `json:"duration_samples"`
	DurationSumMS   int64  `json:"duration_sum_ms"`
}
type RoutingResourceWindow struct {
	From         int64                  `json:"from"`
	Until        int64                  `json:"until"`
	Complete     bool                   `json:"complete"`
	Unattributed int64                  `json:"unattributed"`
	Truncated    bool                   `json:"truncated"`
	Rows         []RoutingResourceCount `json:"rows"`
}

// Completed request journals are shared across processes. In-flight requests are
// excluded; missing trace evidence is explicit, never guessed from a channel ID.
func ReadRoutingResourceWindow(ctx context.Context, now time.Time) (*RoutingResourceWindow, error) {
	w := &RoutingResourceWindow{Until: now.Unix() + 1, Rows: []RoutingResourceCount{}, Complete: true}
	w.From = w.Until - 300
	var logs []Log
	if err := DB.WithContext(ctx).Where("created_at >= ? AND created_at < ? AND request_observed = ?", w.From, w.Until, true).Select("routing_evidence,upstream_attempts").Order("id").Limit(MaxExportRows + 1).Find(&logs).Error; err != nil {
		return nil, err
	}
	if len(logs) > MaxExportRows {
		w.Truncated = true
		w.Complete = false
		logs = logs[:MaxExportRows]
	}
	counts := map[string]*RoutingResourceCount{}
	for _, l := range logs {
		if l.UpstreamAttempts <= 0 {
			continue
		}
		var trace struct {
			Schema   string                `json:"schema"`
			Attempts []RoutingTraceAttempt `json:"attempts"`
		}
		if json.Unmarshal([]byte(l.RoutingEvidence), &trace) != nil || trace.Schema != "routing_trace_v1" || len(trace.Attempts) == 0 {
			w.Unattributed += l.UpstreamAttempts
			continue
		}
		observed := int64(0)
		for _, a := range trace.Attempts {
			if !a.Sent {
				continue
			}
			observed++
			if a.ResourceID == "" || a.EndedAt < a.StartedAt || a.EndedAt == 0 {
				w.Unattributed++
				continue
			}
			if a.EndedAt < w.From*1000 || a.EndedAt >= w.Until*1000 {
				continue
			}
			row := counts[a.ResourceID]
			if row == nil {
				row = &RoutingResourceCount{ResourceID: a.ResourceID}
				counts[a.ResourceID] = row
			}
			row.Attempts++
			if a.Outcome == "success" {
				row.Success++
				row.DurationSamples++
				row.DurationSumMS += a.EndedAt - a.StartedAt
			}
		}
		if observed < l.UpstreamAttempts {
			w.Unattributed += l.UpstreamAttempts - observed
		}
	}
	if w.Unattributed > 0 {
		w.Complete = false
	}
	for _, r := range counts {
		w.Rows = append(w.Rows, *r)
	}
	sort.Slice(w.Rows, func(i, j int) bool { return w.Rows[i].ResourceID < w.Rows[j].ResourceID })
	return w, nil
}
