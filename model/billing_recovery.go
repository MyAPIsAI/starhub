package model

import (
	"encoding/json"
	"gorm.io/gorm"
)

// Recovery is a read projection. It never rewrites response or monetary facts.
func projectBillingRecovery(db *gorm.DB, logs []Log) error {
	ids := []string{}
	for i := range logs {
		if logs[i].ErrorCode != "settlement_failed" {
			continue
		}
		logs[i].BillingRecoveryStatus = "unknown"
		if logs[i].QuotaReservationID != "" {
			ids = append(ids, logs[i].QuotaReservationID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	var reservations []QuotaReservation
	if err := db.Where("id IN ?", ids).Find(&reservations).Error; err != nil {
		return err
	}
	var settlements []QuotaSettlement
	if err := db.Where("reservation_id IN ?", ids).Limit(len(ids)*2 + 1).Find(&settlements).Error; err != nil {
		return err
	}
	for i := range logs {
		entry := &logs[i]
		if entry.BillingRecoveryStatus == "" || entry.RequestID == "" {
			continue
		}
		var reservation *QuotaReservation
		for j := range reservations {
			if reservations[j].ID == entry.QuotaReservationID {
				reservation = &reservations[j]
				break
			}
		}
		if reservation == nil || reservation.UserID != entry.UserID || reservation.TokenID != entry.TokenID || reservation.Released {
			continue
		}
		matches := []QuotaSettlement{}
		for _, settlement := range settlements {
			if settlement.ReservationID == reservation.ID {
				matches = append(matches, settlement)
			}
		}
		if len(matches) != 1 {
			continue
		}
		settlement := matches[0]
		var frozen Log
		if settlement.UserID != entry.UserID || settlement.TokenID != entry.TokenID || json.Unmarshal([]byte(settlement.Payload), &frozen) != nil || frozen.RequestID != entry.RequestID || frozen.UserID != entry.UserID || frozen.TokenID != entry.TokenID || frozen.QuotaReservationID != reservation.ID {
			continue
		}
		if settlement.CompletedAt > 0 && reservation.CompletedAt > 0 {
			entry.BillingRecoveryStatus = "recovered"
			entry.BillingRecoveryCompletedAt = settlement.CompletedAt
		} else if settlement.CompletedAt == 0 && reservation.CompletedAt == 0 {
			entry.BillingRecoveryStatus = "pending"
		}
	}
	return nil
}
