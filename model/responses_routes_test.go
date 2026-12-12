package model

import (
	"context"
	"testing"
)

func TestResponsesRouteProjectionReusesChannelData(t *testing.T) {
	newTestDB(t)
	ch := &Channel{
		Key: "fixture", Models: "alpha,beta", Group: "first,second",
		ResponsesProbeStates: map[string]map[int]ResponsesProbeState{"alpha": {0: ResponsesSupported}},
	}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	routes, err := ListResponsesRoutes(context.Background(), "")
	if err != nil || len(routes) != 4 {
		t.Fatalf("routes = %d, want 4, err = %v", len(routes), err)
	}
	first := routes[0].Channel
	if first == nil || first.ResponsesProbeState("alpha", 0) != ResponsesSupported {
		t.Fatal("channel evidence was not loaded")
	}
	for _, route := range routes {
		if route.ChannelID != ch.ID || route.Channel != first {
			t.Fatalf("route %s/%s did not reuse the channel data", route.Model, route.Group)
		}
	}
}
