package relay

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"starhub/model"
	"time"
)

// SettlementError distinguishes a durable handoff from an unrecorded failure.
type SettlementError struct {
	IntentID          int64
	Recorded          bool
	Cause             error
	Phase             string
	Kind              string
	Attempts          int
	RetainReservation bool
	Handoff           string
	RecordDiagnostics model.QuotaSettlementDiagnostics
}

func (e *SettlementError) Error() string { return e.Cause.Error() }
func (e *SettlementError) Unwrap() error { return e.Cause }

func SettlementOwnsReservation(err error) bool {
	if err == nil {
		return true
	}
	var settlement *SettlementError
	return PricingFailureRecorded(err) || (errors.As(err, &settlement) && (settlement.Recorded || settlement.RetainReservation))
}

func settleDurableQuota(userID, tokenID int64, unlimited bool, delta, actual int64, entry *model.Log) error {
	intent, diagnostics, err := model.RecordQuotaSettlementWithDiagnostics(userID, tokenID, unlimited, delta, actual, entry)
	if err != nil {
		attempts := diagnostics.FreezeAttempts
		if diagnostics.Phase == "materialize" {
			attempts = diagnostics.MaterializeAttempts
		}
		failure := &SettlementError{Recorded: model.QuotaSettlementRecorded(err), Cause: err, Phase: diagnostics.Phase, Kind: model.DatabaseErrorKind(err), Attempts: attempts, RecordDiagnostics: diagnostics}
		if !failure.Recorded && entry != nil && entry.QuotaReservationID != "" {
			failure.RetainReservation = true
			if journalErr := model.JournalQuotaSettlement(userID, tokenID, unlimited, delta, actual, entry); journalErr == nil {
				failure.Recorded, failure.Handoff = true, "journal"
			} else {
				failure.Handoff = "review_required"
			}
			model.MarkQuotaRecoveryRequired(entry.QuotaReservationID)
		}
		logSettlementDiagnostic(entry, failure, false)
		return failure
	}
	settled, claimed, err := model.ApplyQuotaSettlement(intent.ID)
	attempts := 1
	if transientSettlementError(err) {
		// Retry the same frozen intent only after the failed transaction releases
		// its writer. Recovery remains responsible after this short extra budget.
		ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
		defer cancel()
		for transientSettlementError(err) && attempts < 3 && ctx.Err() == nil {
			logSettlementDiagnostic(entry, &SettlementError{IntentID: intent.ID, Recorded: true, Phase: "apply", Kind: model.DatabaseErrorKind(err), Attempts: attempts, RecordDiagnostics: diagnostics}, false)
			timer := time.NewTimer(time.Duration(attempts*10) * time.Millisecond)
			select {
			case <-ctx.Done():
				timer.Stop()
				err = ctx.Err()
			case <-timer.C:
				attempts++
				settled, claimed, err = model.ApplyQuotaSettlementContext(ctx, intent.ID)
			}
		}
	}
	if err != nil {
		failure := &SettlementError{IntentID: intent.ID, Recorded: true, Cause: err, Phase: "apply", Kind: model.DatabaseErrorKind(err), Attempts: attempts, RecordDiagnostics: diagnostics}
		logSettlementDiagnostic(entry, failure, false)
		return failure
	}
	if claimed {
		*entry = *settled
		applyAffiliateRebate(entry.ID)
	}
	if attempts > 1 {
		logSettlementDiagnostic(entry, &SettlementError{IntentID: intent.ID, Recorded: true, Phase: "apply", Attempts: attempts, RecordDiagnostics: diagnostics}, true)
	}
	return nil
}

// RetryQuotaSettlement applies a frozen bill without another upstream call or
// a pricing lookup. Concurrent foreground/background workers claim it once.
func RetryQuotaSettlement(id int64) error {
	entry, claimed, err := model.ApplyQuotaSettlement(id)
	if err != nil {
		logSettlementDiagnostic(nil, &SettlementError{IntentID: id, Recorded: true, Phase: "recovery", Kind: model.DatabaseErrorKind(err), Attempts: 1}, false)
	}
	if err == nil && claimed {
		applyAffiliateRebate(entry.ID)
		logSettlementDiagnostic(entry, &SettlementError{IntentID: id, Recorded: true, Phase: "recovery", Attempts: 1}, true)
	}
	return err
}

func transientSettlementError(err error) bool {
	kind := model.DatabaseErrorKind(err)
	return kind == "deadlock" || kind == "lock_timeout"
}

// SettlementFailureMessage is safe to persist in customer-visible request logs.
func SettlementFailureMessage(err error) string {
	var failure *SettlementError
	if errors.As(err, &failure) {
		return fmt.Sprintf("Usage settlement failed (phase=%s, cause=%s, attempts=%d, freeze_attempts=%d, materialize_attempts=%d, confirmation_reads=%d, recorded=%t, handoff=%s).", failure.Phase, failure.Kind, failure.Attempts, failure.RecordDiagnostics.FreezeAttempts, failure.RecordDiagnostics.MaterializeAttempts, failure.RecordDiagnostics.ConfirmationReads, failure.Recorded, failure.Handoff)
	}
	return "Usage settlement failed; the billing record requires recovery."
}

func logSettlementDiagnostic(entry *model.Log, failure *SettlementError, recovered bool) {
	event := map[string]any{"event": "quota_settlement", "intent_id": failure.IntentID, "phase": failure.Phase, "cause": failure.Kind, "attempts": failure.Attempts, "recorded": failure.Recorded, "recovered": recovered}
	event["handoff"], event["reservation_retained"] = failure.Handoff, failure.RetainReservation
	event["freeze_attempts"], event["materialize_attempts"], event["confirmation_reads"] = failure.RecordDiagnostics.FreezeAttempts, failure.RecordDiagnostics.MaterializeAttempts, failure.RecordDiagnostics.ConfirmationReads
	if entry != nil {
		event["request_id"], event["reservation_id"] = entry.RequestID, entry.QuotaReservationID
	}
	raw, _ := json.Marshal(event)
	log.Print(string(raw))
}
