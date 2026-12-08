package model

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"strconv"
	"time"

	"gorm.io/gorm"
)

// ResourceEntryTakeoverArchive preserves legacy inventory and publication state.
// Gateway credentials remain encrypted in their original channel records.
type ResourceEntryTakeoverArchive struct {
	ID           int64  `gorm:"primaryKey;autoIncrement"`
	ActorID      int64  `gorm:"not null"`
	ReviewDigest string `gorm:"size:64;uniqueIndex;not null"`
	Catalog      string `gorm:"type:text;not null"`
	SyncReceipt  string `gorm:"type:text;not null"`
	Managed      string `gorm:"type:text;not null"`
	Routes       string `gorm:"type:text;not null"`
	BackupPath   string `gorm:"type:text;not null"`
	CreatedAt    int64  `gorm:"not null"`
}

type ResourceEntryTakeoverPreview struct {
	ResourceRevision  int64              `json:"resource_revision"`
	ChannelRevision   int64              `json:"channel_revision"`
	PreviousSnapshot  string             `json:"previous_snapshot"`
	PreviousSource    string             `json:"previous_source"`
	RetiredResources  []string           `json:"retired_resources"`
	RevokedChannelIDs []string           `json:"revoked_channel_ids"`
	RevokedRoutes     int                `json:"revoked_routes"`
	Source            string             `json:"source"`
	ExportRevision    int64              `json:"export_revision"`
	Channels          []ResourceChannel  `json:"channels"`
	Resources         []ResourceInstance `json:"resources"`
	ReviewDigest      string             `json:"review_digest"`
	Published         bool               `json:"published"`
}

type resourceEntryTakeover struct {
	ReviewDigest string
	ActorID      int64
	BackupPath   string
}

func buildResourceEntryTakeover(tx *gorm.DB, catalog *ResourceCatalog, source string, export ResourceEntryExport, plan *resourceEntryPlan) (*ResourceEntryTakeoverPreview, []ResourceGatewayManagedChannel, []ResourceGatewayRoute, error) {
	var imports, mappings int64
	if err := tx.Model(&ResourceEntryImportState{}).Count(&imports).Error; err != nil {
		return nil, nil, nil, err
	}
	if err := tx.Model(&ResourceEntryChannelMapping{}).Count(&mappings).Error; err != nil {
		return nil, nil, nil, err
	}
	if imports != 0 || mappings != 0 || catalog.Snapshot == nil {
		return nil, nil, nil, ErrResourceConflict
	}
	var channels ChannelConfigurationState
	if err := tx.First(&channels, 1).Error; err != nil {
		return nil, nil, nil, err
	}
	if catalog.Revision >= maxResourceRevision || catalog.Snapshot.Sequence >= maxResourceRevision || channels.Revision >= maxResourceRevision {
		return nil, nil, nil, ErrResourceConflict
	}
	preview := &ResourceEntryTakeoverPreview{
		ResourceRevision: catalog.Revision, ChannelRevision: channels.Revision,
		PreviousSnapshot: catalog.Snapshot.ID, PreviousSource: catalog.Snapshot.Source,
		Source: source, ExportRevision: export.Revision, Channels: plan.snapshot.Channels, Resources: plan.snapshot.Instances,
		RetiredResources: []string{}, RevokedChannelIDs: []string{},
	}
	for _, resource := range catalog.Snapshot.Instances {
		preview.RetiredResources = append(preview.RetiredResources, resource.ID)
	}
	sort.Strings(preview.RetiredResources)
	sources := make([]string, 0, len(catalog.Snapshot.Channels))
	for _, channel := range catalog.Snapshot.Channels {
		sources = append(sources, channel.ID)
	}
	managed := []ResourceGatewayManagedChannel{}
	routes := []ResourceGatewayRoute{}
	if len(sources) > 0 {
		if err := tx.Where("source_channel_id IN ?", sources).Order("channel_id").Find(&managed).Error; err != nil {
			return nil, nil, nil, err
		}
	}
	ids := []int64{}
	for _, channel := range managed {
		ids = append(ids, channel.ChannelID)
		preview.RevokedChannelIDs = append(preview.RevokedChannelIDs, strconv.FormatInt(channel.ChannelID, 10))
	}
	if len(ids) > 0 {
		if err := tx.Where("channel_id IN ?", ids).Order("channel_id, model, \"group\"").Find(&routes).Error; err != nil {
			return nil, nil, nil, err
		}
	}
	preview.RevokedRoutes = len(routes)
	var record ResourceCatalogRecord
	if err := tx.First(&record, 1).Error; err != nil {
		return nil, nil, nil, err
	}
	// Bind approval to the complete old state, export content and affected routes.
	// Export digests include credentials but no credentials enter the preview.
	preview.ReviewDigest = entryDigest(struct {
		Preview      *ResourceEntryTakeoverPreview
		Catalog      *ResourceCatalog
		SyncReceipt  string
		ExportDigest string
		Managed      []ResourceGatewayManagedChannel
		Routes       []ResourceGatewayRoute
	}{preview, catalog, record.SyncReceipt, plan.digest, managed, routes})
	return preview, managed, routes, nil
}

func PreviewResourceEntryTakeover(ctx context.Context, source string, export ResourceEntryExport, now time.Time) (*ResourceEntryTakeoverPreview, error) {
	plan, err := prepareResourceEntry(source, export, now)
	if err != nil {
		return nil, err
	}
	var result *ResourceEntryTakeoverPreview
	err = DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		catalog, err := readResourceCatalog(tx)
		if err != nil {
			return err
		}
		result, _, _, err = buildResourceEntryTakeover(tx, catalog, source, export, plan)
		return err
	})
	return result, err
}

func TakeoverResourceEntries(ctx context.Context, source string, export ResourceEntryExport, reviewDigest string, actorID int64, backupPath string, now time.Time) (*ResourceEntryImportReceipt, error) {
	if len(reviewDigest) != 64 || actorID <= 0 || backupPath == "" {
		return nil, ErrInvalidResource
	}
	return importResourceEntries(ctx, source, export, now, &resourceEntryTakeover{reviewDigest, actorID, backupPath})
}

func archiveResourceEntryTakeover(tx *gorm.DB, catalog *ResourceCatalog, source string, export ResourceEntryExport, plan *resourceEntryPlan, takeover *resourceEntryTakeover, now time.Time) error {
	preview, managed, routes, err := buildResourceEntryTakeover(tx, catalog, source, export, plan)
	if err != nil {
		return err
	}
	if preview.ReviewDigest != takeover.ReviewDigest {
		return ErrResourceConflict
	}
	encodedCatalog, err := json.Marshal(catalog)
	if err != nil {
		return err
	}
	encodedManaged, _ := json.Marshal(managed)
	encodedRoutes, _ := json.Marshal(routes)
	var record ResourceCatalogRecord
	if err := tx.First(&record, 1).Error; err != nil {
		return err
	}
	archive := ResourceEntryTakeoverArchive{ActorID: takeover.ActorID, ReviewDigest: takeover.ReviewDigest, Catalog: string(encodedCatalog), SyncReceipt: record.SyncReceipt, Managed: string(encodedManaged), Routes: string(encodedRoutes), BackupPath: takeover.BackupPath, CreatedAt: now.Unix()}
	if err := tx.Create(&archive).Error; err != nil {
		return err
	}
	for _, channel := range managed {
		if err := revokeResourceGatewayChannel(tx, channel.ChannelID); err != nil {
			return err
		}
		if err := tx.Where("channel_id = ?", channel.ChannelID).Delete(&Ability{}).Error; err != nil {
			return err
		}
	}
	// Clearing placements prevents old approvals from transferring to new resources.
	if err := tx.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&ResourcePlacementRecord{}).Error; err != nil {
		return err
	}
	catalog.Placements = map[string]ResourcePlacement{}
	return tx.Model(&ResourceCatalogRecord{}).Where("id = 1").Update("sync_receipt", "").Error
}

var ErrResourceEntryTakeoverBackup = errors.New("resource entry takeover requires an available private SQLite backup directory")
