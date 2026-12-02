package model

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"time"
)

// The receipt projection follows the existing snapshot receiver automatically.
// One row per resource bounds unchanged publication churn without inventing an
// independent publisher event or confusing receipt with process acknowledgement.
type RoutingTierReceipt struct {
	ResourceID      string `gorm:"primaryKey;size:256"`
	SnapshotVersion string
	Checksum        string
	PriceTier       int
	PreviousTier    *int
	ObservedAt      int64 `gorm:"index"`
	Current         bool  `gorm:"index"`
}

func recordRoutingTierReceipt(tx *gorm.DB, s RouteSnapshot, items []RouteItem, old RoutingSnapshotRecord, now time.Time) error {
	previous := map[string]int{}
	var prior RouteSnapshot
	if old.Payload != "" {
		if err := json.Unmarshal([]byte(old.Payload), &prior); err != nil {
			return err
		}
		for _, raw := range prior.Items {
			var item RouteItem
			if err := json.Unmarshal(raw, &item); err != nil {
				return err
			}
			previous[item.ResourceID] = item.PriceTier
		}
	}
	if err := tx.Model(&RoutingTierReceipt{}).Where("current = ?", true).Update("current", false).Error; err != nil {
		return err
	}
	rows := make([]RoutingTierReceipt, 0, len(items))
	for _, item := range items {
		r := RoutingTierReceipt{ResourceID: item.ResourceID, SnapshotVersion: s.SnapshotVersion, Checksum: s.Checksum, PriceTier: item.PriceTier, ObservedAt: now.Unix(), Current: true}
		if tier, ok := previous[item.ResourceID]; ok {
			r.PreviousTier = &tier
		}
		rows = append(rows, r)
	}
	if len(rows) > 0 {
		if err := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "resource_id"}}, DoUpdates: clause.AssignmentColumns([]string{"snapshot_version", "checksum", "price_tier", "previous_tier", "observed_at", "current"})}).CreateInBatches(&rows, 100).Error; err != nil {
			return err
		}
	}
	return tx.Where("current = ? AND observed_at < ?", false, now.Add(-24*time.Hour).Unix()).Delete(&RoutingTierReceipt{}).Error
}
func tierReceiptEvent(r RoutingTierReceipt) RoutingTierEvent {
	return RoutingTierEvent{ID: fmt.Sprintf("receipt:%x", sha256.Sum256([]byte(r.SnapshotVersion+"\x00"+r.ResourceID))), ResourceID: r.ResourceID, SnapshotVersion: r.SnapshotVersion, Checksum: r.Checksum, PriceTier: r.PriceTier, ObservedAt: r.ObservedAt}
}
