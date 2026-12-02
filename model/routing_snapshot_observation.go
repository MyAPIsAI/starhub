package model

import "time"

// RoutingSnapshotObservation exposes only scalar display fields from the loaded snapshot.
// Pricing, protection payloads, policy payloads and unknown publisher evidence stay private.
type RoutingSnapshotObservation struct {
	Version     string                   `json:"snapshot_version"`
	Checksum    string                   `json:"checksum"`
	PublishedAt time.Time                `json:"published_at"`
	Items       []RoutingItemObservation `json:"items"`
}

type RoutingItemObservation struct {
	ResourceID   string  `json:"resource_id"`
	ChannelID    string  `json:"channel_id"`
	ModelID      string  `json:"model_id"`
	ModelName    string  `json:"model_name"`
	PriceTier    int     `json:"price_tier"`
	QualityLevel string  `json:"quality_level"`
	State        string  `json:"state"`
	Trend        string  `json:"trend"`
	Score        float64 `json:"score"`
	LocalState   string  `json:"local_state"`
}

func ObserveLoadedRoutingSnapshot(states []LocalRoutingState, now time.Time) *RoutingSnapshotObservation {
	routingSnapshotState.RLock()
	defer routingSnapshotState.RUnlock()
	snapshot := routingSnapshotState.snapshot
	if snapshot == nil {
		return nil
	}
	result := &RoutingSnapshotObservation{Version: snapshot.SnapshotVersion, Checksum: snapshot.Checksum, PublishedAt: snapshot.PublishedAt, Items: make([]RoutingItemObservation, 0, len(routingSnapshotState.items))}
	byKey := make(map[string]LocalRoutingState, len(states))
	for _, state := range states {
		byKey[state.ResourceKey] = state
	}
	for _, item := range routingSnapshotState.items {
		if item.Score == nil {
			continue
		}
		local := "unknown"
		if state, ok := byKey[RoutingResourceKey(item)]; ok && (item.Protection == nil || state.EndpointGeneration == item.Protection.EndpointGeneration && state.RecoveryEpoch == item.Protection.RecoveryEpoch) {
			switch {
			case state.OpenUntil > now.Unix():
				local = "circuit"
			case state.OpenUntil > 0:
				local = "recovering"
			case state.Degraded:
				local = "downweight"
			default:
				local = "normal"
			}
		}
		result.Items = append(result.Items, RoutingItemObservation{ResourceID: item.ResourceID, ChannelID: item.ChannelID, ModelID: item.ModelID, ModelName: item.ModelName, PriceTier: item.PriceTier, QualityLevel: item.QualityLevel, State: item.State, Trend: item.Trend, Score: *item.Score, LocalState: local})
	}
	return result
}
