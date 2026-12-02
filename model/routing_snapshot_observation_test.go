package model

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestLoadedRoutingObservationIsReadOnlyAndScoped(t *testing.T) {
	newTestDB(t)
	now := time.Now().UTC().Truncate(time.Second)
	ResetRoutingSnapshot()
	if ObserveLoadedRoutingSnapshot(nil, now) != nil {
		t.Fatal("an unloaded process must not expose a snapshot")
	}
	snapshot := testRouteSnapshot(now)
	if err := ApplyRoutingSnapshot(snapshot, now); err != nil {
		t.Fatal(err)
	}
	view := ObserveLoadedRoutingSnapshot(nil, now)
	if view.Version != snapshot.SnapshotVersion || view.Checksum != snapshot.Checksum || !view.PublishedAt.Equal(now) || len(view.Items) != 1 || view.Items[0].Score != 90 || view.Items[0].LocalState != "unknown" {
		t.Fatalf("incorrect observation: %+v", view)
	}
	encoded, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"future_evidence", "policy", "pricing", "protection", "dim_scores"} {
		if strings.Contains(string(encoded), field) {
			t.Fatalf("private publisher field exposed: %s", field)
		}
	}
	view.Items[0].ModelName = "mutated"
	view.Items[0].Score = 0
	if fresh := ObserveLoadedRoutingSnapshot(nil, now); fresh.Items[0].ModelName == "mutated" || fresh.Items[0].Score != 90 {
		t.Fatal("display changes mutated active routing")
	}
}

func TestLoadedRoutingObservationRejectsOldProtectionGeneration(t *testing.T) {
	now := time.Now().UTC()
	_, _ = scoredFixture(t, 1)
	item := RoutingObservationItems()[0]
	base := LocalRoutingState{ResourceKey: RoutingResourceKey(item), EndpointGeneration: item.Protection.EndpointGeneration, RecoveryEpoch: item.Protection.RecoveryEpoch}
	for _, tc := range []struct {
		name string
		edit func(*LocalRoutingState)
		want string
	}{
		{"normal", func(s *LocalRoutingState) {}, "normal"},
		{"open", func(s *LocalRoutingState) { s.OpenUntil = now.Add(time.Minute).Unix() }, "circuit"},
		{"expired circuit", func(s *LocalRoutingState) { s.OpenUntil = now.Add(-time.Minute).Unix() }, "recovering"},
		{"degraded", func(s *LocalRoutingState) { s.Degraded = true }, "downweight"},
		{"wrong endpoint", func(s *LocalRoutingState) { s.EndpointGeneration = "old"; s.Degraded = true }, "unknown"},
		{"wrong epoch", func(s *LocalRoutingState) { s.RecoveryEpoch++; s.OpenUntil = now.Add(time.Minute).Unix() }, "unknown"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			state := base
			tc.edit(&state)
			if got := ObserveLoadedRoutingSnapshot([]LocalRoutingState{state}, now).Items[0].LocalState; got != tc.want {
				t.Fatalf("local state = %s, want %s", got, tc.want)
			}
		})
	}
}
