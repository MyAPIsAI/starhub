package model

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"math/big"
	"starhub/common"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// QuotaSettlement freezes a completed synchronous request's bill before the
// money transaction. Payload contains accounting metadata only, never prompts.
type QuotaSettlement struct {
	ReservationID  string `gorm:"size:64;not null;default:'';index"`
	ID             int64  `gorm:"primaryKey;autoIncrement"`
	UserID         int64  `gorm:"not null"`
	TokenID        int64  `gorm:"not null"`
	TokenUnlimited bool
	Delta          int64
	Actual         int64
	Payload        string `gorm:"type:text;not null"`
	CreatedAt      int64  `gorm:"autoCreateTime"`
	CompletedAt    int64  `gorm:"index;not null;default:0"`
}

var errQuotaAlreadySettled = errors.New("quota intent already settled")

type QuotaSettlementDiagnostics struct {
	Phase               string
	FreezeAttempts      int
	MaterializeAttempts int
	ConfirmationReads   int
}

type QuotaSettlementRecordError struct {
	Cause       error
	Diagnostics QuotaSettlementDiagnostics
}

func (e *QuotaSettlementRecordError) Error() string { return e.Cause.Error() }
func (e *QuotaSettlementRecordError) Unwrap() error { return e.Cause }

func RecordQuotaSettlement(userID, tokenID int64, unlimited bool, delta, actual int64, entry *Log) (*QuotaSettlement, error) {
	intent, _, err := RecordQuotaSettlementWithDiagnostics(userID, tokenID, unlimited, delta, actual, entry)
	return intent, err
}

func RecordQuotaSettlementWithDiagnostics(userID, tokenID int64, unlimited bool, delta, actual int64, entry *Log) (*QuotaSettlement, QuotaSettlementDiagnostics, error) {
	intent, err := prepareQuotaSettlement(userID, tokenID, unlimited, delta, actual, entry)
	if err != nil {
		return nil, QuotaSettlementDiagnostics{Phase: "prepare"}, err
	}
	return recordPreparedQuotaSettlementWithDiagnostics(intent, false)
}

func prepareQuotaSettlement(userID, tokenID int64, unlimited bool, delta, actual int64, entry *Log) (*QuotaSettlement, error) {
	if entry == nil || entry.ID != 0 || actual < 0 || delta > actual || delta < actual-math.MaxInt64 {
		return nil, errors.New("invalid quota settlement intent")
	}
	frozen := *entry
	frozen.UserID, frozen.TokenID = userID, tokenID
	frozen.Quota = actual
	if nanoAdmission(entry.QuotaReservationID) {
		frozen.AmountUnit = common.MoneyUnitNano
		var err error
		frozen.Quota, frozen.QuotaRemainderNano, err = common.NanoQuotaParts(big.NewInt(actual))
		if err != nil {
			return nil, err
		}
	} else if entry.AmountUnit == common.MoneyUnitNano {
		return nil, ErrQuotaReservation
	}
	if frozen.CreatedAt == 0 {
		frozen.CreatedAt = time.Now().Unix()
	}
	payload, err := json.Marshal(frozen)
	if err != nil {
		return nil, err
	}
	intent := &QuotaSettlement{ReservationID: entry.QuotaReservationID, UserID: userID, TokenID: tokenID, TokenUnlimited: unlimited, Delta: delta, Actual: actual, Payload: string(payload)}
	return intent, nil
}

func recordPreparedQuotaSettlement(intent *QuotaSettlement, strict ...bool) (*QuotaSettlement, error) {
	stored, _, err := recordPreparedQuotaSettlementWithDiagnostics(intent, len(strict) > 0 && strict[0])
	return stored, err
}

func recordPreparedQuotaSettlementWithDiagnostics(intent *QuotaSettlement, strict bool) (*QuotaSettlement, QuotaSettlementDiagnostics, error) {
	diagnostics := QuotaSettlementDiagnostics{Phase: "freeze"}
	fail := func(err error) (*QuotaSettlement, QuotaSettlementDiagnostics, error) {
		return nil, diagnostics, &QuotaSettlementRecordError{Cause: err, Diagnostics: diagnostics}
	}
	if intent.ReservationID != "" {
		ctx, cancel := context.WithTimeout(context.Background(), ProductionDatabaseTimeout())
		defer cancel()
		var err error
		for attempt := 0; attempt < 3; attempt++ {
			diagnostics.FreezeAttempts++
			intent, err = stageQuotaSettlementContext(ctx, intent, strict)
			kind := DatabaseErrorKind(err)
			if err == nil || kind != "deadlock" && kind != "lock_timeout" || ctx.Err() != nil || attempt == 2 {
				break
			}
			timer := time.NewTimer(time.Duration(attempt+1) * 10 * time.Millisecond)
			select {
			case <-ctx.Done():
				timer.Stop()
				return fail(ctx.Err())
			case <-timer.C:
			}
		}
		if err != nil {
			return fail(err)
		}
		diagnostics.Phase, diagnostics.MaterializeAttempts, diagnostics.ConfirmationReads = "materialize", 1, 1
		stored, err := materializeQuotaSettlement(intent)
		if err != nil {
			return fail(err)
		}
		return stored, diagnostics, nil
	}
	diagnostics.Phase, diagnostics.MaterializeAttempts = "materialize", 1
	if err := DB.Create(intent).Error; err != nil {
		return fail(err)
	}
	return intent, diagnostics, nil
}

// StagedSettlementError means the reservation owns a durable frozen bill even
// though creating its settlement row must be retried.
type StagedSettlementError struct {
	ReservationID string
	Cause         error
}

func (e *StagedSettlementError) Error() string { return e.Cause.Error() }
func (e *StagedSettlementError) Unwrap() error { return e.Cause }
func QuotaSettlementRecorded(err error) bool {
	var staged *StagedSettlementError
	return errors.As(err, &staged)
}

func stageQuotaSettlement(intent *QuotaSettlement) (*QuotaSettlement, error) {
	return stageQuotaSettlementChecked(intent, false)
}

func stageQuotaSettlementChecked(intent *QuotaSettlement, strict bool) (*QuotaSettlement, error) {
	return stageQuotaSettlementContext(context.Background(), intent, strict)
}

func stageQuotaSettlementContext(ctx context.Context, intent *QuotaSettlement, strict bool) (*QuotaSettlement, error) {
	staged := *intent
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&User{}).Where("id = ?", intent.UserID).UpdateColumn("quota", gorm.Expr("quota")).Error; err != nil {
			return err
		}
		var reservation QuotaReservation
		if err := tx.First(&reservation, "id = ?", intent.ReservationID).Error; err != nil {
			return err
		}
		if reservation.UserID != intent.UserID || reservation.TokenID != intent.TokenID || reservation.Amount != intent.Actual-intent.Delta || reservation.Released {
			return ErrQuotaReservation
		}
		if reservation.SettlementSnapshot != "" {
			prior, err := decodeReservationSettlement(&reservation)
			if err != nil {
				return err
			}
			if strict && !sameQuotaSettlement(prior, intent) {
				return ErrQuotaReservation
			}
			staged = *prior
			return nil
		}
		if reservation.CompletedAt != 0 {
			return ErrQuotaReservation
		}
		staged.CreatedAt = time.Now().Unix()
		raw, err := json.Marshal(staged)
		if err != nil {
			return err
		}
		return tx.Model(&QuotaReservation{}).Where("id = ?", reservation.ID).UpdateColumn("settlement_snapshot", string(raw)).Error
	})
	if err != nil {
		return intent, err
	}
	return &staged, nil
}

func materializeQuotaSettlement(intent *QuotaSettlement) (*QuotaSettlement, error) {
	// The nonempty reservation index arbitrates concurrent foreground/recovery
	// writers. Old unreserved intents retain their historical behavior.
	intent.ID = 0
	createErr := DB.Clauses(clause.OnConflict{DoNothing: true}).Create(intent).Error
	var stored QuotaSettlement
	err := DB.Where("reservation_id = ?", intent.ReservationID).First(&stored).Error
	if err == nil {
		return &stored, nil
	}
	return nil, &StagedSettlementError{ReservationID: intent.ReservationID, Cause: errors.Join(createErr, err)}
}

func MaterializeQuotaSettlement(reservationID string) (*QuotaSettlement, error) {
	var reservation QuotaReservation
	if err := DB.First(&reservation, "id = ?", reservationID).Error; err != nil {
		return nil, err
	}

	intent, err := decodeReservationSettlement(&reservation)
	if err != nil {
		return nil, err
	}
	return materializeQuotaSettlement(intent)
}

func decodeReservationSettlement(reservation *QuotaReservation) (*QuotaSettlement, error) {
	var intent QuotaSettlement
	if reservation.SettlementSnapshot == "" || json.Unmarshal([]byte(reservation.SettlementSnapshot), &intent) != nil || intent.ID != 0 || intent.CompletedAt != 0 || intent.ReservationID != reservation.ID || intent.UserID != reservation.UserID || intent.TokenID != reservation.TokenID || intent.Actual < 0 || intent.Delta > intent.Actual || intent.Delta < intent.Actual-math.MaxInt64 || intent.Actual-intent.Delta != reservation.Amount || reservation.Released {
		return nil, ErrQuotaReservation
	}
	var entry Log
	if json.Unmarshal([]byte(intent.Payload), &entry) != nil || entry.UserID != intent.UserID || entry.TokenID != intent.TokenID || entry.QuotaReservationID != reservation.ID {
		return nil, ErrQuotaReservation
	}
	return &intent, nil
}

func ListUnmaterializedQuotaSettlements(limit int) ([]QuotaReservation, error) {
	var reservations []QuotaReservation
	err := DB.Where("completed_at = 0 AND settlement_snapshot <> ''").Where("NOT EXISTS (SELECT 1 FROM quota_settlements qs WHERE qs.reservation_id = quota_reservations.id)").Order("admitted_at, id").Limit(limit).Find(&reservations).Error
	return reservations, err
}

func ListPendingQuotaSettlements(limit int) ([]QuotaSettlement, error) {
	var intents []QuotaSettlement
	err := DB.Where("completed_at = 0").Order("id ASC").Limit(limit).Find(&intents).Error
	return intents, err
}

// ApplyQuotaSettlement reads the persisted snapshot; stale workers cannot
// replace it or move funds twice. The claim rolls back with any failed log.
func ApplyQuotaSettlement(id int64) (*Log, bool, error) {
	return ApplyQuotaSettlementContext(context.Background(), id)
}

// ApplyQuotaSettlementContext bounds both writer admission and the transaction.
func ApplyQuotaSettlementContext(ctx context.Context, id int64) (*Log, bool, error) {
	db := DB.WithContext(ctx)
	var intent QuotaSettlement
	if err := db.First(&intent, id).Error; err != nil {
		return nil, false, err
	}
	if intent.CompletedAt != 0 {
		return nil, false, nil
	}
	var entry Log
	if err := json.Unmarshal([]byte(intent.Payload), &entry); err != nil {
		return nil, false, err
	}
	err := settleQuotaDB(db, intent.UserID, intent.TokenID, intent.TokenUnlimited, intent.Delta, intent.Actual, &entry, func(tx *gorm.DB) error {
		res := tx.Model(&QuotaSettlement{}).Where("id = ? AND completed_at = 0", id).UpdateColumn("completed_at", time.Now().Unix())
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return errQuotaAlreadySettled
		}
		return nil
	})
	if errors.Is(err, errQuotaAlreadySettled) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return &entry, true, nil
}
