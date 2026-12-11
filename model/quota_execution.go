package model

import (
	"context"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
)

func MarkQuotaExecutionStarted(ctx context.Context, userID, tokenID int64, id, requestID string) error {
	if id == "" {
		return nil
	}
	if requestID == "" {
		requestID = id
	}
	if len(requestID) > 64 {
		return ErrQuotaReservation
	}
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if _, _, err := lockMoneyUser(tx, userID); err != nil {
			return err
		}
		var r QuotaReservation
		if err := tx.First(&r, "id = ?", id).Error; err != nil {
			return err
		}
		if r.UserID != userID || r.TokenID != tokenID || r.CompletedAt != 0 || r.SettlementSnapshot != "" || r.RecoveryRequiredAt > 0 || r.ExecutionRequestID != "" && r.ExecutionRequestID != requestID {
			return ErrQuotaReservation
		}
		if r.ExecutionStartedAt != 0 {
			return nil
		}
		return tx.Model(&r).Updates(map[string]any{"execution_started_at": time.Now().Unix(), "execution_request_id": requestID}).Error
	})
}

func MarkQuotaRecoveryRequired(id string) {
	if id == "" {
		return
	}
	// The pre-send anchor survives even if this diagnostic update cannot write.
	_ = DB.Model(&QuotaReservation{}).Where("id = ? AND completed_at = 0", id).UpdateColumn("recovery_required_at", time.Now().Unix()).Error
}

func ListUncertainQuotaReservations(ctx context.Context, limit int) ([]QuotaReservation, error) {
	var rows []QuotaReservation
	err := DB.WithContext(ctx).Where("completed_at = 0 AND execution_started_at > 0 AND execution_started_at <= ? AND settlement_snapshot = ''", time.Now().Add(-QuotaExecutionReviewAge).Unix()).Where("NOT EXISTS (SELECT 1 FROM tasks WHERE tasks.quota_reservation_id = quota_reservations.id)").Order("execution_started_at, id").Limit(max(1, min(limit, 200))).Find(&rows).Error
	return rows, err
}

// ReleaseUncertainQuotaReservation is an explicit operator decision, never a
// timeout-based refund. The server/worker must be stopped and upstream checked.
func ReleaseUncertainQuotaReservation(id, requestID string, stopped bool, audit AuditLog) error {
	if !stopped || strings.TrimSpace(audit.Username) == "" || strings.TrimSpace(audit.Reason) == "" || len(audit.Reason) > 512 {
		return errors.New("stopped worker confirmation and audit reason are required")
	}
	if pending, err := HasSettlementRecoveryBill(id); err != nil || pending {
		return errors.New("pending or unreadable settlement evidence must be reconciled first")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var r QuotaReservation
		if err := tx.First(&r, "id = ?", id).Error; err != nil {
			return err
		}
		if _, _, err := lockMoneyUser(tx, r.UserID); err != nil {
			return err
		}
		if err := tx.First(&r, "id = ?", id).Error; err != nil {
			return err
		}
		if requestID == "" || r.ExecutionRequestID != requestID || r.CompletedAt != 0 || r.ExecutionStartedAt == 0 || r.ExecutionStartedAt > time.Now().Add(-QuotaExecutionReviewAge).Unix() || r.SettlementSnapshot != "" {
			return ErrQuotaReservation
		}
		var tasks int64
		if err := tx.Model(&Task{}).Where("quota_reservation_id = ?", id).Count(&tasks).Error; err != nil {
			return err
		}
		if tasks != 0 {
			return ErrQuotaReservation
		}
		if err := tx.Model(&r).UpdateColumn("recovery_required_at", 0).Error; err != nil {
			return err
		}
		if err := releaseQuotaDB(tx, r.UserID, r.TokenID, !r.Limited, r.Amount, r.ID); err != nil {
			return err
		}
		audit.Method, audit.Path, audit.Status, audit.RequestID = "CLI", "/operator/quota-reservations/"+id+"/release", 200, requestID
		return tx.Create(&audit).Error
	})
}
