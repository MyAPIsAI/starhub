package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"time"

	"starhub/config"
	"starhub/model"
)

var ErrResourceEntryImportConfiguration = errors.New("resource entry import is not configured correctly")
var ErrResourceEntryExportUnavailable = errors.New("resource catalog export is unavailable or invalid")

func fetchResourceEntryExport(ctx context.Context, cfg config.ResourceEntryImport) (*model.ResourceEntryExport, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.BaseURL+"/internal/catalog-entry/export", nil)
	if err != nil {
		return nil, ErrResourceEntryExportUnavailable
	}
	req.Header.Set("Authorization", "Bearer "+cfg.Token)
	req.Header.Set("Accept", "application/json")
	client := &http.Client{Timeout: cfg.Timeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(req)
	if err != nil {
		return nil, ErrResourceEntryExportUnavailable
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, ErrResourceEntryExportUnavailable
	}
	// Never surface parser errors or an upstream error body: either may carry keys.
	body, err := io.ReadAll(io.LimitReader(response.Body, (8<<20)+1))
	if err != nil || len(body) > 8<<20 {
		return nil, ErrResourceEntryExportUnavailable
	}
	var envelope struct {
		Success bool                       `json:"success"`
		Data    *model.ResourceEntryExport `json:"data"`
		Message string                     `json:"message,omitempty"`
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&envelope); err != nil || !envelope.Success || envelope.Data == nil {
		return nil, ErrResourceEntryExportUnavailable
	}
	if decoder.Decode(new(any)) != io.EOF {
		return nil, ErrResourceEntryExportUnavailable
	}
	return envelope.Data, nil
}

func PullResourceEntries(ctx context.Context) (*model.ResourceEntryImportReceipt, error) {
	cfg, err := config.LoadResourceEntryImport(os.Getenv)
	if err != nil || cfg.BaseURL == "" {
		return nil, ErrResourceEntryImportConfiguration
	}
	ctx, cancel := context.WithTimeout(ctx, cfg.Timeout)
	defer cancel()
	export, err := fetchStableResourceEntryExport(ctx, cfg)
	if err != nil {
		return nil, err
	}
	return model.ImportResourceEntries(ctx, cfg.Source, *export, time.Now())
}

func fetchStableResourceEntryExport(ctx context.Context, cfg config.ResourceEntryImport) (*model.ResourceEntryExport, error) {
	first, err := fetchResourceEntryExport(ctx, cfg)
	if err != nil {
		return nil, err
	}
	second, err := fetchResourceEntryExport(ctx, cfg)
	if err != nil {
		return nil, err
	}
	// Schema 1 exports revision and tables through separate reads. Require two
	// identical observations so a write during export cannot be imported as a
	// stable revision. Response timestamps are deliberately excluded.
	first.GeneratedAt = second.GeneratedAt
	if !reflect.DeepEqual(first, second) {
		return nil, ErrResourceEntryExportUnavailable
	}
	return second, nil
}

// ResourceEntryTakeover always fetches the configured source; clients never send keys.
func ResourceEntryTakeover(ctx context.Context, reviewDigest string, actorID int64) (*model.ResourceEntryTakeoverPreview, *model.ResourceEntryImportReceipt, error) {
	cfg, err := config.LoadResourceEntryImport(os.Getenv)
	if err != nil || cfg.BaseURL == "" {
		return nil, nil, ErrResourceEntryImportConfiguration
	}
	ctx, cancel := context.WithTimeout(ctx, cfg.Timeout)
	defer cancel()
	export, err := fetchStableResourceEntryExport(ctx, cfg)
	if err != nil {
		return nil, nil, err
	}
	preview, err := model.PreviewResourceEntryTakeover(ctx, cfg.Source, *export, time.Now())
	if err != nil {
		return nil, nil, err
	}
	if reviewDigest == "" {
		return preview, nil, nil
	}
	if preview.ReviewDigest != reviewDigest {
		return nil, nil, model.ErrResourceConflict
	}
	directory := os.Getenv("STARHUB_RESOURCE_ENTRY_BACKUP_DIR")
	if directory == "" || !filepath.IsAbs(directory) || model.CurrentDialect() != "sqlite" {
		return nil, nil, model.ErrResourceEntryTakeoverBackup
	}
	// A private per-operation directory also protects VACUUM's temporary file.
	if err := os.MkdirAll(directory, 0700); err != nil {
		return nil, nil, model.ErrResourceEntryTakeoverBackup
	}
	private, err := os.MkdirTemp(directory, "takeover-")
	if err != nil {
		return nil, nil, model.ErrResourceEntryTakeoverBackup
	}
	backup, err := model.CreateSQLiteBackup(ctx, private)
	if err != nil {
		return nil, nil, model.ErrResourceEntryTakeoverBackup
	}
	receipt, err := model.TakeoverResourceEntries(ctx, cfg.Source, *export, reviewDigest, actorID, backup, time.Now())
	return nil, receipt, err
}

// RunResourceEntryImports is opt-in. Failure preserves the last committed
// inventory, and publication is always a separate explicit operation.
func RunResourceEntryImports(ctx context.Context) {
	cfg, err := config.LoadResourceEntryImport(os.Getenv)
	if err != nil || cfg.Interval == 0 {
		return
	}
	pull := func() {
		if _, err := PullResourceEntries(ctx); err != nil && ctx.Err() == nil {
			switch {
			case errors.Is(err, model.ErrResourceConflict):
				log.Print("resource entry import failed: source, revision or local ownership conflict")
			case errors.Is(err, model.ErrInvalidResource):
				log.Print("resource entry import failed: unsupported or invalid catalog configuration")
			default:
				log.Print("resource entry import failed: export or persistence unavailable")
			}
		}
	}
	pull()
	ticker := time.NewTicker(cfg.Interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			pull()
		}
	}
}
