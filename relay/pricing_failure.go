package relay

import (
	"errors"
	"starhub/model"
)

// PricingSettlementError reports that the original bill could not be priced.
// Recorded means a durable zero-charge refund owns the reservation, even if
// applying it must be retried after a storage failure.
type PricingSettlementError struct {
	IntentID int64
	Recorded bool
	Cause    error
}

func (e *PricingSettlementError) Error() string {
	return errors.Join(ErrPricingExpression, e.Cause).Error()
}
func (e *PricingSettlementError) Unwrap() error { return errors.Join(ErrPricingExpression, e.Cause) }

func PricingFailureRecorded(err error) bool {
	var failure *PricingSettlementError
	return errors.As(err, &failure) && failure.Recorded
}

func markPricingFailure(entry *model.Log) {
	entry.Status = 2
	entry.Quota = 0
	entry.ExactFeeMicroUSD = 0
	entry.ExactFeeNanoUSD = ""
	entry.FailureStage = "billing"
	entry.ErrorCode = "pricing_expression_failed"
	entry.ErrorMessage = "The frozen billing expression failed. No charge was collected; the reservation is refunded."
}

func settlePricingFailure(userID, tokenID int64, unlimited bool, preQuota int64, entry *model.Log) error {
	evidence, err := MarkBillingEvidenceFailure(entry.BillingEvidence)
	if err != nil {
		return errors.Join(ErrPricingExpression, err)
	}
	entry.BillingEvidence = evidence
	markPricingFailure(entry)
	intent, err := model.RecordQuotaSettlement(userID, tokenID, unlimited, -preQuota, 0, entry)
	if err != nil {
		return &PricingSettlementError{Recorded: model.QuotaSettlementRecorded(err), Cause: err}
	}
	_, _, err = model.ApplyQuotaSettlement(intent.ID)
	return &PricingSettlementError{IntentID: intent.ID, Recorded: true, Cause: err}
}
