package controller

import (
	"fmt"
	"net/http/httptest"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/dto"
	"strings"
	"testing"
)

func TestQuotaAdmissionProtocolContract(t *testing.T) {
	for _, inbound := range []dto.InboundFormat{dto.InboundOpenAI, dto.InboundClaude, dto.InboundGemini} {
		for _, sample := range []struct {
			err    error
			status int
			code   string
		}{
			{relay.ErrInsufficientUserQuota, 402, "insufficient_balance"},
			{relay.ErrInsufficientTokenQuota, 403, "token_quota_exhausted"},
			{model.ErrPricingNotReady, 503, "pricing_not_ready"},
		} {
			w := httptest.NewRecorder()
			writePreConsumeError(w, inbound, fmt.Errorf("wrapped: %w", sample.err))
			if w.Code != sample.status || (inbound == dto.InboundOpenAI && !strings.Contains(w.Body.String(), sample.code)) {
				t.Fatalf("%s: %d %s", inbound, w.Code, w.Body)
			}
		}
	}
}
