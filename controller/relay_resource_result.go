package controller

import (
	"context"
	"errors"

	"starhub/metric"
	"starhub/middleware"
	"starhub/model"
)

func (f *relayFlow) recordProviderReadFailure(err error) {
	if errors.Is(err, context.Canceled) || errors.Is(f.ctx.Err(), context.Canceled) {
		f.attempt.RecordResourceResult(metric.ResourceCancelled)
		return
	}
	f.attempt.RecordResourceResult(metric.ResourceFailure)
}

// finalizeResourceObservation separates delivery cancellation from provider facts.
// Explicit terminal results are frozen by AttemptSpan and must remain unchanged.
func (f *relayFlow) finalizeResourceObservation(ch *model.Channel, res attemptResult, status int) {
	if f.attempt.ResourceResult() == metric.ResourceUnspecified {
		cancelled := errors.Is(f.ctx.Err(), context.Canceled) || errors.Is(res.cause, context.Canceled)
		if observation := middleware.RequestObservation(f.ctx); observation != nil {
			cancelled = cancelled || observation.ClientDisconnected
		}
		switch {
		case res.outcome == attemptSuccess:
			f.attempt.RecordResourceResult(metric.ResourceSuccess)
		case status == 401 || status == 403 || status == 404 || status == 429 || status >= 500:
			f.attempt.RecordResourceResult(metric.ResourceFailure)
		case cancelled:
			f.attempt.RecordResourceResult(metric.ResourceCancelled)
		}
	}
	outcome := map[attemptOutcome]string{attemptSuccess: "success", attemptClientError: "client_error", attemptUpstreamError: "upstream_error", attemptUnsupported: "unsupported", attemptUncertain: "uncertain"}[res.outcome]
	if f.attempt.ResourceResult() == metric.ResourceCancelled {
		outcome = "cancelled"
	}
	f.captureRoutingTrace(ch, f.protection.sent, outcome, status)
}
