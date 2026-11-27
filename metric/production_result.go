package metric

// ResourceResult is independent of relay retry, delivery and billing outcomes.
// The zero value deliberately retains the legacy classification for callers
// that have not supplied a confirmed upstream observation.
type ResourceResult uint8

const (
	ResourceUnspecified ResourceResult = iota
	ResourceSuccess
	ResourceFailure
	ResourceCustomerError
	ResourceCancelled
	ResourceUnknown
	ResourceLocalError
)

const ProductionClassificationVersion = "responses-observed-v1"

func (a *AttemptSpan) ResourceResult() ResourceResult {
	if a == nil {
		return ResourceUnspecified
	}
	return a.resourceResult
}

// RecordResourceResult freezes the first explicit upstream result. Later local
// settlement or delivery failures cannot overwrite a confirmed upstream fact.
func (a *AttemptSpan) RecordResourceResult(result ResourceResult) {
	if a != nil && !a.ended && a.resourceResult == ResourceUnspecified && result > ResourceUnspecified && result <= ResourceLocalError {
		a.resourceResult = result
	}
}

func (a *AttemptSpan) productionOutcome() (string, bool) {
	if !a.sent {
		return "unsent", false
	}
	switch a.resourceResult {
	case ResourceSuccess:
		return "success", true
	case ResourceFailure:
		return "failure", true
	case ResourceCustomerError:
		return "failure", false
	case ResourceCancelled, ResourceUnknown, ResourceLocalError:
		return "uncertain", false
	}
	if a.outcome == AttemptSuccess {
		return "success", true
	}
	if a.outcome == AttemptUncertain {
		return "uncertain", false
	}
	if a.outcome == AttemptClientError && a.statusCode != 401 && a.statusCode != 403 && a.statusCode != 404 && a.statusCode != 429 {
		return "failure", false
	}
	return "failure", true
}
