package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"starhub/model"
)

func TestResourceEntryTakeoverRequiresVerifiedBackup(t *testing.T) {
	resourceTestDB(t)
	ctx := context.Background()
	legacy := model.ResourceSnapshot{ID: "old", Sequence: 100, PublishedAt: time.Now().UTC().Format(time.RFC3339), Source: "legacy", Channels: []model.ResourceChannel{}, Instances: []model.ResourceInstance{}}
	if _, err := model.SaveResourceSnapshot(ctx, 0, legacy); err != nil {
		t.Fatal(err)
	}
	input := entryServiceExport()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		current := input
		current.GeneratedAt = time.Now().UTC()
		json.NewEncoder(w).Encode(map[string]any{"success": true, "data": current})
	}))
	defer server.Close()
	configureEntryPull(t, server.URL)
	preview, _, err := ResourceEntryTakeover(ctx, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("STARHUB_RESOURCE_ENTRY_BACKUP_DIR", "")
	if _, _, err := ResourceEntryTakeover(ctx, preview.ReviewDigest, 1); !errors.Is(err, model.ErrResourceEntryTakeoverBackup) {
		t.Fatalf("missing backup accepted: %v", err)
	}
	path := filepath.Join(t.TempDir(), "not-a-directory")
	if err := os.WriteFile(path, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STARHUB_RESOURCE_ENTRY_BACKUP_DIR", path)
	if _, _, err := ResourceEntryTakeover(ctx, preview.ReviewDigest, 1); !errors.Is(err, model.ErrResourceEntryTakeoverBackup) {
		t.Fatalf("failed backup accepted: %v", err)
	}
	before, err := model.ReadResourceCatalog(ctx)
	if err != nil || before.Snapshot.ID != "old" {
		t.Fatal("failed backup changed inventory")
	}
	t.Setenv("STARHUB_RESOURCE_ENTRY_BACKUP_DIR", t.TempDir())
	_, receipt, err := ResourceEntryTakeover(ctx, preview.ReviewDigest, 1)
	if err != nil || receipt.Resources != 1 || receipt.Published {
		t.Fatalf("takeover failed: %v", err)
	}
	var archive model.ResourceEntryTakeoverArchive
	if err := model.DB.First(&archive).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.VerifySQLiteSnapshot(ctx, archive.BackupPath); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(archive.BackupPath); err != nil || info.Size() == 0 {
		t.Fatal("verified backup missing")
	}
	restored := filepath.Join(t.TempDir(), "restored.db")
	if err := model.RestoreSQLiteSnapshot(ctx, archive.BackupPath, restored); err != nil {
		t.Fatalf("backup not restorable: %v", err)
	}
}
