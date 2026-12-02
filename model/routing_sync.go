package model

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"gorm.io/gorm"
)

type RoutingInstanceHeartbeat struct {
	ID        string    `gorm:"primaryKey;size:128" json:"instance_id"`
	Version   string    `json:"snapshot_version"`
	Checksum  string    `json:"checksum"`
	LoadedAt  time.Time `json:"loaded_at"`
	LastSeen  time.Time `gorm:"index" json:"last_seen"`
	LastError string    `json:"last_error"`
}

// ReloadRoutingSnapshot validates durable state before opening the local routing gate.
// The writer lock prevents an older read from replacing a concurrently received snapshot.
func ReloadRoutingSnapshot(ctx context.Context, now time.Time) (reloadErr error) {
	defer func() {
		routingSnapshotState.Lock()
		defer routingSnapshotState.Unlock()
		routingSnapshotState.reloadError = ""
		if reloadErr != nil {
			routingSnapshotState.reloadError = reloadErr.Error()
		}
	}()
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockRoutingWriter(tx); err != nil {
			return err
		}
		routingSnapshotState.Lock()
		defer routingSnapshotState.Unlock()
		var row RoutingSnapshotRecord
		if err := tx.First(&row, 1).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		} else if err != nil {
			return err
		}
		var snapshot RouteSnapshot
		if json.Unmarshal([]byte(row.Payload), &snapshot) != nil {
			return errors.New("invalid stored routing snapshot")
		}
		items, err := snapshot.Validate(now)
		if err != nil {
			return err
		}
		if row.Version != snapshot.SnapshotVersion || row.Checksum != snapshot.Checksum || !row.PublishedAt.Equal(snapshot.PublishedAt) {
			return errors.New("stored routing receipt mismatch")
		}
		if current := routingSnapshotState.snapshot; current != nil {
			if current.SnapshotVersion == snapshot.SnapshotVersion && current.Checksum == snapshot.Checksum && current.PublishedAt.Equal(snapshot.PublishedAt) {
				return nil
			}
			if !snapshot.PublishedAt.After(current.PublishedAt) {
				return errors.New("stored routing snapshot would roll back loaded state")
			}
		} else if now.Sub(snapshot.PublishedAt) > 3*time.Minute {
			return errors.New("stored routing snapshot is stale; waiting for publisher synchronization")
		}
		routingSnapshotState.snapshot, routingSnapshotState.items, routingSnapshotState.loadedAt = &snapshot, items, now
		return nil
	})
}

func RecordRoutingHeartbeat(ctx context.Context, now time.Time) error {
	routingSnapshotState.RLock()
	row := RoutingInstanceHeartbeat{ID: routingBootID, LastSeen: now, LoadedAt: routingSnapshotState.loadedAt, LastError: routingSnapshotState.reloadError}
	if snapshot := routingSnapshotState.snapshot; snapshot != nil {
		row.Version, row.Checksum = snapshot.SnapshotVersion, snapshot.Checksum
	}
	routingSnapshotState.RUnlock()
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Save(&row).Error; err != nil {
			return err
		}
		return tx.Where("last_seen < ?", now.Add(-24*time.Hour)).Delete(&RoutingInstanceHeartbeat{}).Error
	})
}

func RoutingSynchronizationStatus(ctx context.Context, now time.Time) (map[string]any, error) {
	var receipt *RoutingSnapshotRecord
	var row RoutingSnapshotRecord
	if err := DB.WithContext(ctx).Omit("payload").First(&row, 1).Error; err == nil {
		receipt = &row
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	var instances []RoutingInstanceHeartbeat
	if err := DB.WithContext(ctx).Where("last_seen >= ?", now.Add(-30*time.Second)).Order("id").Find(&instances).Error; err != nil {
		return nil, err
	}
	var catalog ResourceCatalogRecord
	if err := DB.WithContext(ctx).First(&catalog, 1).Error; err != nil {
		return nil, err
	}
	var inventory *ResourceSnapshot
	if catalog.Snapshot != "" {
		if err := json.Unmarshal([]byte(catalog.Snapshot), &inventory); err != nil {
			return nil, err
		}
	}
	var received any
	if receipt != nil {
		received = map[string]any{"snapshot_version": receipt.Version, "checksum": receipt.Checksum, "published_at": receipt.PublishedAt, "received_at": receipt.ReceivedAt, "scope": "database"}
	}
	var inventoryStatus any
	if inventory != nil {
		inventoryStatus = map[string]any{"id": inventory.ID, "sequence": inventory.Sequence, "source": inventory.Source, "published_at": inventory.PublishedAt, "received_at": inventory.ReceivedAt, "revision": catalog.Revision}
	}
	var directoryReceipt *ResourceDirectoryReceipt
	if catalog.SyncReceipt != "" {
		if err := json.Unmarshal([]byte(catalog.SyncReceipt), &directoryReceipt); err != nil {
			return nil, err
		}
	}
	fleet, err := ReadRoutingFleet(ctx, now)
	if err != nil {
		return nil, err
	}
	return map[string]any{"received": received, "serving_process": RoutingPolicyInstanceStatus(now), "instances": instances, "heartbeat_active_seconds": 30, "fleet_complete": fleet.Complete, "fleet": fleet, "inventory": inventoryStatus, "directory_receipt": directoryReceipt}, nil
}
