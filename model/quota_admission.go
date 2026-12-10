package model

import (
	"math/big"
	"time"

	"starhub/common"
)

type QuotaAdmissionError struct {
	Cause    error
	Snapshot common.QuotaAdmissionSnapshot
}

func (e *QuotaAdmissionError) Error() string { return e.Cause.Error() }
func (e *QuotaAdmissionError) Unwrap() error { return e.Cause }

func quotaAdmissionFailure(cause error, scope string, required, available, reserved *big.Int, periodID int64) error {
	return &QuotaAdmissionError{Cause: cause, Snapshot: common.QuotaAdmissionSnapshot{
		Schema: 1, Scope: scope, RequiredNano: required.String(), AvailableNano: available.String(),
		ReservedNano: reserved.String(), PeriodID: periodID, CapturedAt: time.Now().Unix(),
	}}
}
