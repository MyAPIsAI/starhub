package model

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"gorm.io/gorm"
)

const ResourceDirectorySchema = "resource_directory_v1"

type ResourceDirectoryPush struct {
	Schema   string           `json:"schema"`
	Source   string           `json:"source"`
	Checksum string           `json:"checksum"`
	Snapshot ResourceSnapshot `json:"snapshot"`
}

type ResourceDirectoryReceipt struct {
	Schema           string    `json:"schema"`
	Source           string    `json:"source"`
	SnapshotID       string    `json:"snapshot_id"`
	Sequence         int64     `json:"sequence"`
	Checksum         string    `json:"checksum"`
	ResourceRevision int64     `json:"resource_revision"`
	ReceivedAt       time.Time `json:"received_at"`
	PublishedAt      string    `json:"published_at"`
	Scope            string    `json:"scope"`
}

// ContentChecksum covers the typed inventory; receive time is assigned by this gateway.
func (push ResourceDirectoryPush) ContentChecksum() string {
	snapshot := push.Snapshot
	snapshot.ReceivedAt = ""
	encoded, err := json.Marshal(struct {
		Schema   string           `json:"schema"`
		Source   string           `json:"source"`
		Snapshot ResourceSnapshot `json:"snapshot"`
	}{push.Schema, push.Source, snapshot})
	if err != nil {
		return ""
	}
	return fmt.Sprintf("sha256:%x", sha256.Sum256(encoded))
}

func ApplyResourceDirectory(ctx context.Context, push ResourceDirectoryPush, now time.Time) (*ResourceDirectoryReceipt, bool, error) {
	if push.Schema != ResourceDirectorySchema || !resourceText(push.Source, 256, true) || push.Source != push.Snapshot.Source || push.Checksum == "" || push.Checksum != push.ContentChecksum() {
		return nil, false, fmt.Errorf("%w: directory envelope or checksum", ErrInvalidResource)
	}
	if expected := os.Getenv("RESOURCE_DIRECTORY_SOURCE"); expected != "" && push.Source != expected {
		return nil, false, fmt.Errorf("%w: unexpected directory source", ErrInvalidResource)
	}
	if err := validateResourceSnapshot(push.Snapshot); err != nil {
		return nil, false, err
	}
	published, _ := time.Parse(time.RFC3339Nano, push.Snapshot.PublishedAt)
	if published.After(now.Add(time.Minute)) {
		return nil, false, fmt.Errorf("%w: future directory publication", ErrInvalidResource)
	}
	push.Snapshot.ReceivedAt = now.UTC().Format(time.RFC3339Nano)
	encoded, err := json.Marshal(push.Snapshot)
	if err != nil || len(encoded) > 1<<20 {
		return nil, false, ErrInvalidResource
	}
	var receipt ResourceDirectoryReceipt
	duplicate := false
	err = DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Claim the catalog writer before reading; use the same order as manual edits.
		if err := tx.Model(&ResourceCatalogRecord{}).Where("id = 1").UpdateColumn("revision", gorm.Expr("revision")).Error; err != nil {
			return err
		}
		var record ResourceCatalogRecord
		if err := tx.First(&record, 1).Error; err != nil {
			return err
		}
		if err := rejectManagedEntryInventoryReplacement(tx); err != nil {
			return err
		}
		if record.SyncReceipt != "" {
			if json.Unmarshal([]byte(record.SyncReceipt), &receipt) != nil {
				return errors.New("invalid stored directory receipt")
			}
			if receipt.Source != push.Source {
				return fmt.Errorf("%w: directory source is pinned", ErrResourceConflict)
			}
			if receipt.Sequence == push.Snapshot.Sequence {
				if receipt.SnapshotID != push.Snapshot.ID || receipt.Checksum != push.Checksum {
					return fmt.Errorf("%w: conflicting directory version", ErrResourceConflict)
				}
				duplicate = true
				return nil
			}
			if push.Snapshot.Sequence < receipt.Sequence || push.Snapshot.ID == receipt.SnapshotID {
				return fmt.Errorf("%w: old or reused directory version", ErrResourceConflict)
			}
		}
		catalog, err := readResourceCatalog(tx)
		if err != nil {
			return err
		}
		if catalog.Revision >= maxResourceRevision {
			return ErrResourceConflict
		}
		if catalog.Snapshot != nil {
			oldPublished, err := time.Parse(time.RFC3339Nano, catalog.Snapshot.PublishedAt)
			if err != nil || !published.After(oldPublished) {
				return fmt.Errorf("%w: out of order directory publication", ErrResourceConflict)
			}
			if catalog.Snapshot.Source != push.Source {
				// A first adoption from another source cannot inherit existing authorization.
				sources := map[string]bool{}
				for _, channel := range catalog.Snapshot.Channels {
					sources[channel.ID] = true
				}
				if err := invalidateResourceGatewaySources(tx, sources); err != nil {
					return err
				}
				if err := tx.Model(&ResourcePlacementRecord{}).Where("enabled = ?", true).Update("enabled", false).Error; err != nil {
					return err
				}
			}
		}
		if err := storeResourceSnapshot(tx, catalog, push.Snapshot, encoded); err != nil {
			return err
		}
		receipt = ResourceDirectoryReceipt{Schema: ResourceDirectorySchema, Source: push.Source, SnapshotID: push.Snapshot.ID, Sequence: push.Snapshot.Sequence, Checksum: push.Checksum, ResourceRevision: catalog.Revision + 1, ReceivedAt: now, PublishedAt: push.Snapshot.PublishedAt, Scope: "database_inventory"}
		raw, _ := json.Marshal(receipt)
		return tx.Model(&ResourceCatalogRecord{}).Where("id = 1").Updates(map[string]any{"revision": receipt.ResourceRevision, "updated_at": now.Unix(), "sync_receipt": string(raw)}).Error
	})
	if err != nil {
		return nil, false, err
	}
	return &receipt, duplicate, nil
}
