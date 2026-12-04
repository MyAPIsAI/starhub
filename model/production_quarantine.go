package model

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
)

var ErrProductionQuarantine = errors.New("production metadata requires quarantine review")

func QuarantineProductionAttempts(ctx context.Context, rows []ProductionAttemptRecord, reason string, now time.Time) error {
	if len(rows) == 0 || len(rows) > 64 {
		return ErrProductionEvidence
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	reason = string([]rune(reason)[:min(160, len([]rune(reason)))])
	return productionTransaction(DB.WithContext(ctx), func(tx *gorm.DB) error {
		return tx.Model(&ProductionAttemptRecord{}).Where("id IN ? AND delivered_at=0 AND quarantined_at=0", ids).Updates(map[string]any{"quarantined_at": now.Unix(), "quarantine_reason": reason, "last_error": reason}).Error
	})
}

func ReadQuarantinedProductionAttempts(ctx context.Context) ([]ProductionAttemptRecord, error) {
	rows := []ProductionAttemptRecord{}
	err := DB.WithContext(ctx).Where("quarantined_at>0 AND delivered_at=0").Order("quarantined_at,id").Limit(64).Find(&rows).Error
	return rows, err
}

// Requeue preserves attempt identity and payload. It never acknowledges delivery.
func RequeueProductionAttempts(ctx context.Context, ids []string) error {
	if len(ids) == 0 || len(ids) > 64 {
		return ErrProductionQuarantine
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if id == "" || seen[id] {
			return ErrProductionQuarantine
		}
		seen[id] = true
	}
	return productionTransaction(DB.WithContext(ctx), func(tx *gorm.DB) error {
		result := tx.Model(&ProductionAttemptRecord{}).Where("id IN ? AND delivered_at=0 AND quarantined_at>0", ids).Updates(map[string]any{"quarantined_at": 0, "quarantine_reason": "", "next_attempt_at": 0})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != int64(len(ids)) {
			return ErrProductionQuarantine
		}
		return nil
	})
}
