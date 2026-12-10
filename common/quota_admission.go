package common

import "net/http"

// QuotaAdmissionSnapshot contains facts from the rejecting reservation transaction.
type QuotaAdmissionSnapshot struct {
	Schema        int    `json:"schema"`
	Scope         string `json:"scope"`
	RequiredNano  string `json:"required_nano"`
	AvailableNano string `json:"available_nano"`
	ReservedNano  string `json:"reserved_nano"`
	PeriodID      int64  `json:"period_id,omitempty"`
	CapturedAt    int64  `json:"captured_at"`
}

func ObserveQuotaAdmission(w http.ResponseWriter, evidence *QuotaAdmissionSnapshot) {
	if evidence == nil {
		return
	}
	for range 32 {
		if observer, ok := w.(interface{ RecordQuotaAdmission(QuotaAdmissionSnapshot) }); ok {
			observer.RecordQuotaAdmission(*evidence)
			return
		}
		unwrapper, ok := w.(interface{ Unwrap() http.ResponseWriter })
		if !ok {
			return
		}
		w = unwrapper.Unwrap()
	}
}
