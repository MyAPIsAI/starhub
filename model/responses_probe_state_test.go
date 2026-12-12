package model

import (
	"context"
	"testing"
)

func TestResponsesProbeKeepsLastDecisiveState(t *testing.T) {
	newTestDB(t)
	ch := &Channel{
		Key: "test-upstream", Models: "text-fixture",
		ProtocolProbes: map[string]ChannelProtocolProbe{
			"Responses|text-fixture": {Protocol: "Responses", Model: "text-fixture", HTTPStatus: 404},
		},
	}
	if err := InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	for _, check := range []struct {
		httpStatus int
		ok         bool
		want       ResponsesProbeState
	}{
		{429, false, ResponsesUnsupported},
		{200, false, ResponsesUnsupported},
		{200, true, ResponsesSupported},
		{0, false, ResponsesSupported},
		{503, false, ResponsesSupported},
	} {
		if err := RecordChannelProtocolProbe(context.Background(), ch, ChannelProtocolProbe{
			Protocol: "Responses", Model: "text-fixture", HTTPStatus: check.httpStatus, OK: check.ok,
		}); err != nil {
			t.Fatal(err)
		}
		current, err := GetChannelByID(ch.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got := current.ResponsesProbeState("text-fixture", 0); got != check.want {
			t.Fatalf("after HTTP %d (ok=%t), stored capability = %v, want %v", check.httpStatus, check.ok, got, check.want)
		}
		if latest := current.ProtocolProbes["Responses|text-fixture"]; latest.HTTPStatus != check.httpStatus || latest.OK != check.ok {
			t.Fatalf("latest diagnostic was not retained: %+v", latest)
		}
	}
}
