package model

import (
	"context"
	"encoding/json"
	"errors"
	"gorm.io/gorm/clause"
	"sort"
	"time"
)

type RoutingTierEvent struct {
	ID              string `gorm:"primaryKey;size:128" json:"event_id"`
	ResourceID      string `gorm:"size:256;index" json:"resource_id"`
	SnapshotVersion string `gorm:"size:128" json:"snapshot_version"`
	Checksum        string `gorm:"size:128" json:"checksum"`
	PriceTier       int    `json:"price_tier"`
	ObservedAt      int64  `gorm:"index" json:"observed_at"`
}

func RecordRoutingTierEvent(ctx context.Context, e RoutingTierEvent, now time.Time) error {
	if e.ID == "" || len(e.ID) > 128 || e.ResourceID == "" || len(e.ResourceID) > 256 || e.SnapshotVersion == "" || len(e.SnapshotVersion) > 128 || e.Checksum == "" || len(e.Checksum) > 128 || e.PriceTier < 0 || e.PriceTier > 1000000 || e.ObservedAt < now.Add(-24*time.Hour).Unix() || e.ObservedAt > now.Add(5*time.Second).Unix() {
		return errors.New("invalid tier event")
	}
	result := DB.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&e)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		var old RoutingTierEvent
		if err := DB.WithContext(ctx).First(&old, "id = ?", e.ID).Error; err != nil {
			return err
		}
		a, _ := json.Marshal(old)
		b, _ := json.Marshal(e)
		if string(a) != string(b) {
			return errors.New("conflicting tier event identity")
		}
	}
	return DB.WithContext(ctx).Where("observed_at < ?", now.Add(-24*time.Hour).Unix()).Delete(&RoutingTierEvent{}).Error
}

type RoutingTierComparison struct {
	Source       string           `json:"source"`
	Event        RoutingTierEvent `json:"event"`
	LoadedTier   *int             `json:"loaded_tier"`
	PreviousTier *int             `json:"previous_tier"`
	State        string           `json:"state"`
}

func ReadRoutingTierComparisons(ctx context.Context, now time.Time) ([]RoutingTierComparison, error) {
	events := []RoutingTierEvent{}
	if err := DB.WithContext(ctx).Where("observed_at >= ?", now.Add(-24*time.Hour).Unix()).Order("observed_at DESC, id DESC").Limit(200).Find(&events).Error; err != nil {
		return nil, err
	}
	loaded := ObserveLoadedRoutingSnapshot(nil, now)
	receipts := []RoutingTierReceipt{}
	if err := DB.WithContext(ctx).Where("current = ? AND observed_at >= ?", true, now.Add(-24*time.Hour).Unix()).Order("observed_at DESC, resource_id").Limit(200).Find(&receipts).Error; err != nil {
		return nil, err
	}
	receiptByEvent := map[string]RoutingTierReceipt{}
	for _, r := range receipts {
		event := tierReceiptEvent(r)
		events = append(events, event)
		receiptByEvent[event.ID] = r
	}
	sort.SliceStable(events, func(i, j int) bool { return events[i].ObservedAt > events[j].ObservedAt })
	events = events[:min(200, len(events))]
	result := []RoutingTierComparison{}
	seen := map[string]bool{}
	for i, e := range events {
		if seen[e.ResourceID] {
			continue
		}
		seen[e.ResourceID] = true
		c := RoutingTierComparison{Event: e, State: "not_loaded", Source: "publisher_event"}
		if r, ok := receiptByEvent[e.ID]; ok {
			c.Source = "received_snapshot"
			c.PreviousTier = r.PreviousTier
		}
		for _, prior := range events[i+1:] {
			if prior.ResourceID == e.ResourceID && c.PreviousTier == nil {
				tier := prior.PriceTier
				c.PreviousTier = &tier
				break
			}
		}
		if loaded != nil {
			if loaded.Version != e.SnapshotVersion || loaded.Checksum != e.Checksum {
				c.State = "different_snapshot"
			} else {
				for _, item := range loaded.Items {
					if item.ResourceID == e.ResourceID {
						tier := item.PriceTier
						c.LoadedTier = &tier
						c.State = "aligned"
						if tier != e.PriceTier {
							c.State = "mismatch"
						}
						break
					}
				}
			}
		}
		result = append(result, c)
	}
	return result, nil
}
