package model

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"starhub/common"
)

func legacyEntryTakeoverFixture(t *testing.T) (*Channel, ResourceEntryExport, *ResourceEntryTakeoverPreview) {
	t.Helper()
	ch, expected, bindings := publicationFixture(t)
	ctx := context.Background()
	publication, err := PreviewResourcePublication(ctx, expected, bindings)
	if err != nil || !publication.Ready {
		t.Fatalf("publication: %v", err)
	}
	if _, err := PublishResourceGateway(ctx, expected, bindings, publication.ReviewDigest, 1); err != nil {
		t.Fatal(err)
	}
	catalog, err := ReadResourceCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	snapshot := *catalog.Snapshot
	snapshot.Sequence = 100
	if _, err := SaveResourceSnapshot(ctx, catalog.Revision, snapshot); err != nil {
		t.Fatal(err)
	}
	input := entryExportFixture()
	if err := DB.Model(&ResourceCatalogRecord{}).Where("id = 1").Update("sync_receipt", `{"source":"legacy-receipt"}`).Error; err != nil {
		t.Fatal(err)
	}
	preview, err := PreviewResourceEntryTakeover(ctx, "primary", input, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	return ch, input, preview
}

func TestResourceEntryTakeoverArchivesRevokesAndRemainsIdempotent(t *testing.T) {
	ch, input, preview := legacyEntryTakeoverFixture(t)
	ctx := context.Background()
	if len(preview.RevokedChannelIDs) != 1 || preview.RevokedRoutes != 2 || len(preview.RetiredResources) != 2 {
		t.Fatalf("incomplete preview: %+v", preview)
	}
	encoded := entryDigest(preview)
	if len(encoded) != 64 || strings.Contains(preview.ReviewDigest, "entry-secret") {
		t.Fatal("invalid review")
	}
	ordinary := addChannel(t, "Unrelated", "default", "unrelated", 0, 1, common.ChannelStatusEnabled)
	// A normal channel edit invalidates the earlier preview.
	if _, err := TakeoverResourceEntries(ctx, "primary", input, preview.ReviewDigest, 1, "private-backup.db", time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatalf("stale channel version accepted: %v", err)
	}
	preview, err := PreviewResourceEntryTakeover(ctx, "primary", input, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ImportResourceEntries(ctx, "primary", input, time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatalf("normal import bypassed ownership: %v", err)
	}
	receipt, err := TakeoverResourceEntries(ctx, "primary", input, preview.ReviewDigest, 1, "private-backup.db", time.Now())
	if err != nil || receipt.Published {
		t.Fatalf("takeover: %+v %v", receipt, err)
	}
	var archive ResourceEntryTakeoverArchive
	if err := DB.First(&archive).Error; err != nil {
		t.Fatal(err)
	}
	if archive.ActorID != 1 || archive.BackupPath != "private-backup.db" || !strings.Contains(archive.Catalog, "inventory-1") || !strings.Contains(archive.Routes, "alpha") || strings.Contains(archive.Catalog+archive.Managed+archive.Routes, ch.Key) {
		t.Fatal("archive incomplete or leaked credentials")
	}
	if archive.SyncReceipt != `{"source":"legacy-receipt"}` {
		t.Fatal("legacy receipt not archived")
	}
	var record ResourceCatalogRecord
	if err := DB.First(&record, 1).Error; err != nil || record.SyncReceipt != "" {
		t.Fatal("legacy receipt remained active")
	}
	old, err := GetChannelByID(ch.ID)
	if err != nil || old.Key != ch.Key || old.Status != ch.Status {
		t.Fatal("old shared channel or credential changed")
	}
	var routes, publications int64
	DB.Model(&ResourceGatewayRoute{}).Where("channel_id = ?", ch.ID).Count(&routes)
	DB.Model(&ResourceGatewayPublication{}).Count(&publications)
	if routes != 0 || publications != 1 {
		t.Fatal("old routes survived or publication history was deleted")
	}
	if got, err := GetSatisfiedChannel("default", "unrelated"); err != nil || got.ID != ordinary.ID {
		t.Fatal("unrelated routing changed")
	}
	catalog, err := ReadResourceCatalog(ctx)
	if err != nil || catalog.Snapshot.Sequence <= 100 {
		t.Fatal("sequence did not advance past legacy inventory")
	}
	for _, placement := range catalog.Placements {
		if placement.Enabled {
			t.Fatal("new resource inherited publication")
		}
	}
	if !importEntry(t, input).Duplicate {
		t.Fatal("takeover did not establish idempotent importer ownership")
	}
	input.Revision++
	importEntry(t, input)
	if _, err := PreviewResourceEntryTakeover(ctx, "primary", input, time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("managed directory can be taken over again")
	}
}

func TestResourceEntryTakeoverRejectsChangedExportAndCatalog(t *testing.T) {
	for _, change := range []string{"export", "catalog"} {
		t.Run(change, func(t *testing.T) {
			_, input, preview := legacyEntryTakeoverFixture(t)
			ctx := context.Background()
			if change == "export" {
				input.Channels[0].Keys = []string{"rotated"}
			} else {
				catalog, err := ReadResourceCatalog(ctx)
				if err != nil {
					t.Fatal(err)
				}
				resource := catalog.Snapshot.Instances[0]
				placement := catalog.Placements[resource.ID]
				placement.Enabled = false
				if _, err := SaveResourcePlacement(ctx, catalog.Revision, resource.ID, placement); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := TakeoverResourceEntries(ctx, "primary", input, preview.ReviewDigest, 1, "private-backup.db", time.Now()); !errors.Is(err, ErrResourceConflict) {
				t.Fatalf("changed state accepted: %v", err)
			}
			var count int64
			DB.Model(&ResourceEntryTakeoverArchive{}).Count(&count)
			if count != 0 {
				t.Fatal("failed preview created archive")
			}
		})
	}
}

func TestResourceEntryTakeoverRollsBackArchiveAndRoutesOnImportFailure(t *testing.T) {
	ch, input, preview := legacyEntryTakeoverFixture(t)
	ctx := context.Background()
	before, err := ReadResourceCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	callback := "test:reject_takeover_state"
	if err := DB.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "resource_entry_import_states" {
			tx.AddError(errors.New("injected state failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { DB.Callback().Create().Remove(callback) })
	if _, err := TakeoverResourceEntries(ctx, "primary", input, preview.ReviewDigest, 1, "private-backup.db", time.Now()); err == nil {
		t.Fatal("injected failure succeeded")
	}
	after, err := ReadResourceCatalog(ctx)
	if err != nil || entryDigest(before) != entryDigest(after) {
		t.Fatal("failed takeover changed catalog")
	}
	for _, entity := range []any{&ResourceEntryImportState{}, &ResourceEntryChannelMapping{}, &ResourceEntryTakeoverArchive{}} {
		var count int64
		if err := DB.Model(entity).Count(&count).Error; err != nil || count != 0 {
			t.Fatal("failed takeover left state")
		}
	}
	var owner ResourceGatewayManagedChannel
	if err := DB.First(&owner, "channel_id = ?", ch.ID).Error; err != nil || !owner.Active {
		t.Fatal("rollback lost old publication")
	}
}
