package relay

import (
	"errors"
	"starhub/model"
)

// SettlementError distinguishes a durable handoff from an unrecorded failure.
type SettlementError struct {
	IntentID int64
	Recorded bool
	Cause    error
}

func (e *SettlementError) Error() string { return e.Cause.Error() }
func (e *SettlementError) Unwrap() error { return e.Cause }

func SettlementOwnsReservation(err error) bool {
	if err == nil {
		return true
	}
	var settlement *SettlementError
	return PricingFailureRecorded(err) || (errors.As(err, &settlement) && settlement.Recorded)
}

func settleDurableQuota(userID, tokenID int64, unlimited bool, delta, actual int64, entry *model.Log) error {
	intent, err := model.RecordQuotaSettlement(userID, tokenID, unlimited, delta, actual, entry)
	if err != nil {
		return &SettlementError{Recorded: model.QuotaSettlementRecorded(err), Cause: err}
	}
	settled, claimed, err := model.ApplyQuotaSettlement(intent.ID)
	if err != nil {
		return &SettlementError{IntentID: intent.ID, Recorded: true, Cause: err}
	}
	if claimed {
		*entry = *settled
		applyAffiliateRebate(entry.ID)
	}
	return nil
}

// RetryQuotaSettlement applies a frozen bill without another upstream call or
// a pricing lookup. Concurrent foreground/background workers claim it once.
func RetryQuotaSettlement(id int64) error {
	entry, claimed, err := model.ApplyQuotaSettlement(id)
	if err == nil && claimed {
		applyAffiliateRebate(entry.ID)
	}
	return err
}
