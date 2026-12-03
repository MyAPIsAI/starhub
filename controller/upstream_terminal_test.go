package controller

import (
	"net/http/httptest"
	"strconv"
	"testing"

	"starhub/internal/upstream"
	"starhub/relay/dto"
)

func TestUpstreamTerminalHTTPContract(t *testing.T) {
	for _, tc := range []struct{ upstream, client int }{
		{400, 400}, {401, 502}, {403, 502}, {429, 429},
		{500, 502}, {502, 502}, {503, 503}, {504, 504},
	} {
		t.Run(strconv.Itoa(tc.upstream), func(t *testing.T) {
			recorder := httptest.NewRecorder()
			flow := newRelayFlow(t.Context(), recorder, relayRequest{}, dto.InboundOpenAI, "chat")
			defer flow.finish()
			flow.lastUpstream = relayProtection{status: tc.upstream, verdict: upstream.Verdict{Class: "upstream_failure", Delay: 7}}
			if !flow.upstreamTerminal() || recorder.Code != tc.client || recorder.Header().Get("Retry-After") != "7" {
				t.Fatalf("upstream=%d client=%d retry-after=%q, want %d/7", tc.upstream, recorder.Code, recorder.Header().Get("Retry-After"), tc.client)
			}
		})
	}
}
