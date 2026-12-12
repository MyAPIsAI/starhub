package model

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"starhub/common"
	"starhub/relay/channel"
)

// One source owns the imported inventory. Local channel IDs are allocated by
// StarHub; upstream IDs are never used as database primary keys.
type ResourceEntryImportState struct {
	ID              int    `gorm:"primaryKey"`
	Source          string `gorm:"size:64;not null"`
	Revision        int64  `gorm:"not null"`
	Digest          string `gorm:"size:64;not null"`
	InventoryDigest string `gorm:"size:64;not null"`
	ImportedAt      int64  `gorm:"not null"`
	CheckedAt       int64  `gorm:"not null;default:0"`
}

type ResourceEntryChannelMapping struct {
	Source        string `gorm:"primaryKey;size:64"`
	UpstreamID    int64  `gorm:"primaryKey;autoIncrement:false"`
	ChannelID     int64  `gorm:"uniqueIndex;not null"`
	Fingerprint   string `gorm:"size:64;not null"`
	InputDigest   string `gorm:"size:64;not null"`
	SourceEnabled bool   `gorm:"not null"`
	Archived      bool   `gorm:"not null"`
}

type ResourceEntryImportReceipt struct {
	Source           string                   `json:"source"`
	Revision         int64                    `json:"revision"`
	ResourceRevision int64                    `json:"resource_revision"`
	ChannelRevision  int64                    `json:"channel_revision"`
	Duplicate        bool                     `json:"duplicate"`
	Published        bool                     `json:"published"`
	Bindings         []ResourceChannelBinding `json:"bindings"`
	Resources        int                      `json:"resources"`
	ArchivedChannels int                      `json:"archived_channels"`
}

type ResourceEntryImportStatus struct {
	Source     string                   `json:"source"`
	Revision   int64                    `json:"revision"`
	ImportedAt int64                    `json:"imported_at"`
	CheckedAt  int64                    `json:"checked_at"`
	Bindings   []ResourceChannelBinding `json:"bindings"`
}

func ReadResourceEntryImportStatus(ctx context.Context) (*ResourceEntryImportStatus, error) {
	result := &ResourceEntryImportStatus{Bindings: []ResourceChannelBinding{}}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var state ResourceEntryImportState
		if err := tx.First(&state, 1).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		} else if err != nil {
			return err
		}
		result.Source, result.Revision, result.ImportedAt, result.CheckedAt = state.Source, state.Revision, state.ImportedAt, state.CheckedAt
		var mappings []ResourceEntryChannelMapping
		if err := tx.Where("source = ? AND archived = ?", state.Source, false).Order("upstream_id").Find(&mappings).Error; err != nil {
			return err
		}
		for _, mapping := range mappings {
			result.Bindings = append(result.Bindings, ResourceChannelBinding{SourceChannelID: resourceEntrySourceID(state.Source, mapping.UpstreamID), GatewayChannelID: strconv.FormatInt(mapping.ChannelID, 10)})
		}
		return nil
	})
	return result, err
}

func entryDigest(value any) string {
	encoded, _ := json.Marshal(value)
	return fmt.Sprintf("%x", sha256.Sum256(encoded))
}

func rejectManagedEntryInventoryReplacement(tx *gorm.DB) error {
	var count int64
	if err := tx.Model(&ResourceEntryImportState{}).Count(&count).Error; err != nil {
		return err
	}
	if count != 0 {
		return fmt.Errorf("%w: inventory is owned by the managed catalog importer", ErrResourceConflict)
	}
	return nil
}

// Operational status, counters, priorities and per-key failure state remain
// local. Only source-owned connection and model fields participate in drift.
func entryChannelFingerprint(ch Channel) string {
	if ch.Type == channel.ChannelTypeAzure {
		return entryDigest(struct{ Legacy, APIVersion string }{entryChannelLegacyFingerprint(ch), ch.APIVersion})
	}
	return entryChannelLegacyFingerprint(ch)
}

func entryChannelLegacyFingerprint(ch Channel) string {
	return entryDigest(struct {
		Name                                 string
		Type                                 int
		Key, KeyMode, BaseURL, Models, Group string
		TaskPluginID                         int64
	}{ch.Name, ch.Type, ch.Key, ch.KeyMode, ch.BaseURL, ch.Models, ch.Group, ch.TaskPluginID})
}

func checkEntryMapping(tx *gorm.DB, mapping ResourceEntryChannelMapping) (*Channel, error) {
	var ch Channel
	if err := tx.First(&ch, "id = ?", mapping.ChannelID).Error; err != nil {
		return nil, fmt.Errorf("%w: imported channel is missing", ErrResourceConflict)
	}
	if entryChannelFingerprint(ch) != mapping.Fingerprint {
		return nil, fmt.Errorf("%w: imported channel has local configuration edits", ErrResourceConflict)
	}
	var owner ResourceGatewayManagedChannel
	if err := tx.First(&owner, "channel_id = ?", ch.ID).Error; err != nil || owner.SourceChannelID != resourceEntrySourceID(mapping.Source, mapping.UpstreamID) {
		return nil, fmt.Errorf("%w: imported channel ownership changed", ErrResourceConflict)
	}
	return &ch, nil
}

// PrepareResourceEntryProbe preserves the source upstream name and per-model
// groups for diagnostic probes. It does not publish or admit customer traffic.
func PrepareResourceEntryProbe(ctx context.Context, ch *Channel, name string) error {
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return prepareResourceEntryProbeTx(tx, ch, name)
	})
}

func prepareResourceEntryProbeTx(tx *gorm.DB, ch *Channel, name string) error {
	var mapping ResourceEntryChannelMapping
	if err := tx.First(&mapping, "channel_id = ?", ch.ID).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	if mapping.Archived || entryChannelFingerprint(*ch) != mapping.Fingerprint {
		return ErrResourceConflict
	}
	catalog, err := readResourceCatalog(tx)
	if err != nil {
		return err
	}
	if catalog.Snapshot == nil {
		return ErrResourceConflict
	}
	for _, instance := range catalog.Snapshot.Instances {
		if instance.ChannelID == resourceEntrySourceID(mapping.Source, mapping.UpstreamID) && instance.CanonicalModel == name {
			ch.RuntimeModel = instance.UpstreamModel
			ch.RuntimeProbeContext = common.HashKey(fmt.Sprintf("resource-probe:%s:%s:%d:%s", mapping.Source, mapping.Fingerprint, catalog.Revision, instance.UpstreamModel))
			if instance.AllowedGroups != nil {
				ch.Group = strings.Join(*instance.AllowedGroups, ",")
			}
			return nil
		}
	}
	return ErrResourceConflict
}

// ImportResourceEntries applies one complete export atomically. It stages
// inventory and credentials, and never publishes or grants ordinary abilities.
func ImportResourceEntries(ctx context.Context, source string, export ResourceEntryExport, now time.Time) (*ResourceEntryImportReceipt, error) {
	return importResourceEntries(ctx, source, export, now, nil)
}

func importResourceEntries(ctx context.Context, source string, export ResourceEntryExport, now time.Time, takeover *resourceEntryTakeover) (*ResourceEntryImportReceipt, error) {
	plan, err := prepareResourceEntry(source, export, now)
	if err != nil {
		return nil, err
	}
	receipt := &ResourceEntryImportReceipt{Source: source, Revision: export.Revision, Bindings: []ResourceChannelBinding{}, Resources: len(plan.snapshot.Instances)}
	err = DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// The catalog lock precedes the channel lock, as in publication commits.
		claim := tx.Model(&ResourceCatalogRecord{}).Where("id = 1 AND revision >= 0 AND revision < ?", maxResourceRevision).UpdateColumn("revision", gorm.Expr("revision"))
		if claim.Error != nil {
			return claim.Error
		}
		if claim.RowsAffected != 1 {
			return ErrResourceConflict
		}
		catalog, err := readResourceCatalog(tx)
		if err != nil {
			return err
		}
		var state ResourceEntryImportState
		stateErr := tx.First(&state, 1).Error
		if stateErr != nil && !errors.Is(stateErr, gorm.ErrRecordNotFound) {
			return stateErr
		}
		if stateErr == nil && catalog.Snapshot == nil {
			return fmt.Errorf("%w: imported inventory is missing", ErrResourceConflict)
		}
		if takeover == nil && catalog.Snapshot != nil && (stateErr != nil || catalog.Snapshot.Source != plan.snapshot.Source || entryDigest(catalog.Snapshot) != state.InventoryDigest) {
			return fmt.Errorf("%w: inventory belongs to another producer or was edited locally", ErrResourceConflict)
		}
		if stateErr == nil && (state.Source != source || export.Revision < state.Revision || (export.Revision == state.Revision && state.Digest != plan.digest)) {
			return fmt.Errorf("%w: source or export revision changed incompatibly", ErrResourceConflict)
		}
		if err := tx.Model(&ChannelConfigurationState{}).Where("id = 1").UpdateColumn("revision", gorm.Expr("revision")).Error; err != nil {
			return err
		}
		if takeover != nil {
			if err := archiveResourceEntryTakeover(tx, catalog, source, export, plan, takeover, now); err != nil {
				return err
			}
		}
		var mappings []ResourceEntryChannelMapping
		if err := tx.Where("source = ?", source).Find(&mappings).Error; err != nil {
			return err
		}
		byID, existing := map[int64]ResourceEntryChannelMapping{}, map[int64]*Channel{}
		for _, mapping := range mappings {
			ch, err := checkEntryMapping(tx, mapping)
			if err != nil {
				return err
			}
			byID[mapping.UpstreamID], existing[mapping.UpstreamID] = mapping, ch
		}
		if stateErr == nil && state.Revision == export.Revision {
			receipt.Duplicate = true
			for _, id := range plan.upstreamIDs {
				mapping, ok := byID[id]
				if !ok || mapping.Archived {
					return ErrResourceConflict
				}
				receipt.Bindings = append(receipt.Bindings, ResourceChannelBinding{SourceChannelID: resourceEntrySourceID(source, id), GatewayChannelID: strconv.FormatInt(mapping.ChannelID, 10)})
			}
			receipt.ResourceRevision = catalog.Revision
			var channelState ChannelConfigurationState
			if err := tx.First(&channelState, 1).Error; err != nil {
				return err
			}
			receipt.ChannelRevision = channelState.Revision
			return tx.Model(&state).Update("checked_at", now.Unix()).Error
		}
		if err := advanceChannelConfigurationRevision(tx); err != nil {
			return err
		}
		present := map[int64]bool{}
		for i, desired := range plan.channels {
			upstreamID := plan.upstreamIDs[i]
			present[upstreamID] = true
			mapping, exists := byID[upstreamID]
			inputDigest := entryDigest(export.Channels[i])
			if !exists {
				if err := tx.Create(&desired).Error; err != nil {
					return err
				}
				mapping = ResourceEntryChannelMapping{Source: source, UpstreamID: upstreamID, ChannelID: desired.ID}
				owner := ResourceGatewayManagedChannel{ChannelID: desired.ID, SourceChannelID: resourceEntrySourceID(source, upstreamID)}
				if err := tx.Create(&owner).Error; err != nil {
					return err
				}
			} else {
				current := existing[upstreamID]
				changed := mapping.InputDigest != inputDigest || mapping.Archived
				priorNameInput := export.Channels[i]
				priorNameInput.Name = current.Name
				// Restore the previous name and verify the entire prior input digest.
				// This proves no connection, credential or resource field also changed.
				nameOnly := changed && !mapping.Archived && current.Name != desired.Name && entryDigest(priorNameInput) == mapping.InputDigest
				if nameOnly {
					current.Name = desired.Name
					if err := tx.Model(&Channel{}).Where("id = ?", current.ID).Update("name", current.Name).Error; err != nil {
						return err
					}
				} else if changed {
					if err := revokeResourceGatewayChannel(tx, current.ID); err != nil {
						return err
					}
					if err := tx.Where("channel_id = ?", current.ID).Delete(&Ability{}).Error; err != nil {
						return err
					}
					if current.Key != desired.Key {
						current.MultiKeyStatus = ""
					}
					current.APIVersion = desired.APIVersion
					current.Name, current.Type, current.Key, current.KeyMode, current.BaseURL, current.Models, current.Group = desired.Name, desired.Type, desired.Key, desired.KeyMode, desired.BaseURL, desired.Models, desired.Group
					if mapping.SourceEnabled != export.Channels[i].Enabled || mapping.Archived {
						current.Status = desired.Status
					}
					current.ProtocolProbes, current.ModelObservations, current.ResponsesProbeStates = nil, nil, nil
					current.pruneModelCapabilities()
					if err := tx.Save(current).Error; err != nil {
						return err
					}
				}
				desired = *current
				if len(plan.channels[i].ModelCapabilities) > 0 {
					if desired.ModelCapabilities == nil {
						desired.ModelCapabilities = map[string]string{}
					}
					for name, hint := range plan.channels[i].ModelCapabilities {
						desired.ModelCapabilities[name] = hint
					}
					desired.pruneModelCapabilities()
					if err := tx.Model(&Channel{}).Where("id = ?", desired.ID).Select("ModelCapabilities").Updates(&desired).Error; err != nil {
						return err
					}
				}
			}
			mapping.Fingerprint, mapping.InputDigest, mapping.SourceEnabled, mapping.Archived = entryChannelFingerprint(desired), inputDigest, export.Channels[i].Enabled, false
			if err := tx.Save(&mapping).Error; err != nil {
				return err
			}
			if _, err := ensureChannelModelMetadata(tx, SplitList(desired.Models)); err != nil {
				return err
			}
			receipt.Bindings = append(receipt.Bindings, ResourceChannelBinding{SourceChannelID: resourceEntrySourceID(source, upstreamID), GatewayChannelID: strconv.FormatInt(desired.ID, 10)})
		}
		for _, mapping := range mappings {
			if present[mapping.UpstreamID] || mapping.Archived {
				continue
			}
			ch := existing[mapping.UpstreamID]
			if err := revokeResourceGatewayChannel(tx, ch.ID); err != nil {
				return err
			}
			if err := tx.Where("channel_id = ?", ch.ID).Delete(&Ability{}).Error; err != nil {
				return err
			}
			ch.Status, ch.Key, ch.MultiKeyStatus = common.ChannelStatusManuallyDisabled, "", ""
			ch.ProtocolProbes, ch.ModelObservations, ch.ResponsesProbeStates = nil, nil, nil
			if err := tx.Save(ch).Error; err != nil {
				return err
			}
			mapping.Archived, mapping.SourceEnabled, mapping.Fingerprint = true, false, entryChannelFingerprint(*ch)
			if err := tx.Save(&mapping).Error; err != nil {
				return err
			}
			receipt.ArchivedChannels++
		}
		if catalog.Snapshot != nil && plan.snapshot.Sequence <= catalog.Snapshot.Sequence {
			if catalog.Snapshot.Sequence >= maxResourceRevision {
				return ErrResourceConflict
			}
			plan.snapshot.Sequence = catalog.Snapshot.Sequence + 1
		}
		plan.snapshot.ReceivedAt = now.UTC().Format(time.RFC3339Nano)
		encoded, _ := json.Marshal(plan.snapshot)
		if err := storeResourceSnapshot(tx, catalog, plan.snapshot, encoded); err != nil {
			return err
		}
		prior := map[string]ResourceInstance{}
		if catalog.Snapshot != nil {
			for _, instance := range catalog.Snapshot.Instances {
				prior[instance.ID] = instance
			}
		}
		for _, instance := range plan.snapshot.Instances {
			placement := plan.placements[instance.ID]
			if previous, ok := catalog.Placements[instance.ID]; ok && sameResourceGatewayIdentity(prior[instance.ID], instance) {
				placement = previous
			}
			if instance.Status != "available" {
				placement.Enabled = false
			}
			groups, _ := json.Marshal(placement.GroupIDs)
			row := ResourcePlacementRecord{ResourceID: instance.ID, ModelID: placement.ModelID, GroupIDs: string(groups), Enabled: placement.Enabled}
			if err := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "resource_id"}}, DoUpdates: clause.AssignmentColumns([]string{"model_id", "group_ids", "enabled"})}).Create(&row).Error; err != nil {
				return err
			}
		}
		if err := tx.Model(&ResourceCatalogRecord{}).Where("id = 1").Updates(map[string]any{"revision": catalog.Revision + 1, "updated_at": now.Unix()}).Error; err != nil {
			return err
		}
		state = ResourceEntryImportState{ID: 1, Source: source, Revision: export.Revision, Digest: plan.digest, InventoryDigest: entryDigest(plan.snapshot), ImportedAt: now.Unix(), CheckedAt: now.Unix()}
		if err := tx.Save(&state).Error; err != nil {
			return err
		}
		var channelState ChannelConfigurationState
		if err := tx.First(&channelState, 1).Error; err != nil {
			return err
		}
		receipt.ResourceRevision, receipt.ChannelRevision = catalog.Revision+1, channelState.Revision
		return nil
	})
	if err != nil {
		return nil, err
	}
	return receipt, nil
}
