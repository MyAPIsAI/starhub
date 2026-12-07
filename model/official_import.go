package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"reflect"
	"strings"
	"time"

	"gorm.io/gorm"
	"starhub/pkg/pricingtime"
)

type OfficialImportRow struct {
	Model  string            `json:"model"`
	Prices map[string]string `json:"prices"`
	Limits map[string]int64  `json:"limits,omitempty"`
}
type OfficialImport struct {
	SourceURL   string              `json:"source_url"`
	Currency    string              `json:"currency"`
	Unit        string              `json:"unit"`
	Conditions  string              `json:"conditions"`
	RetrievedAt string              `json:"retrieved_at"`
	Models      []OfficialImportRow `json:"models"`
}
type OfficialReferenceRecord struct {
	SourceURL   string            `json:"source_url"`
	Currency    string            `json:"currency"`
	Unit        string            `json:"unit"`
	Conditions  string            `json:"conditions"`
	RetrievedAt string            `json:"retrieved_at"`
	ImportedAt  string            `json:"imported_at"`
	Prices      map[string]string `json:"prices"`
	Limits      map[string]int64  `json:"limits,omitempty"`
}
type OfficialImportChange struct {
	Model  string    `json:"model"`
	Before ModelMeta `json:"before"`
	After  ModelMeta `json:"after"`
}
type OfficialImportPreview struct {
	Revision int64                  `json:"revision"`
	Changes  []OfficialImportChange `json:"changes"`
}

func officialPriceFields(meta *ModelMeta) map[string]**float64 {
	return map[string]**float64{"input_per_m": &meta.OfficialInputPerM, "output_per_m": &meta.OfficialOutputPerM, "cache_read_per_m": &meta.OfficialCacheReadPerM, "cache_write_per_m": &meta.OfficialCacheWritePerM, "cache_write_5m_per_m": &meta.OfficialCacheWrite5mPerM, "cache_write_1h_per_m": &meta.OfficialCacheWrite1hPerM}
}

func validateOfficialImport(input OfficialImport) error {
	source, err := url.Parse(input.SourceURL)
	if err != nil || source.Scheme != "https" || source.Hostname() == "" || source.User != nil || source.Fragment != "" || len(input.SourceURL) > 2048 {
		return fmt.Errorf("source_url must be an HTTPS source without credentials or fragments")
	}
	if input.Currency != "USD" || input.Unit != "per_million_tokens" {
		return fmt.Errorf("only USD per_million_tokens references are supported; convert and verify other units before import")
	}
	retrieved, err := time.Parse(time.RFC3339, input.RetrievedAt)
	if err != nil || retrieved.After(time.Now().Add(5*time.Minute)) {
		return fmt.Errorf("retrieved_at must be a non-future RFC3339 timestamp")
	}
	if strings.TrimSpace(input.Conditions) == "" || len(input.Conditions) > 4096 {
		return fmt.Errorf("conditions must describe the applicable pricing scope")
	}
	if len(input.Models) == 0 || len(input.Models) > 200 {
		return fmt.Errorf("import requires between 1 and 200 existing models")
	}
	seen := map[string]bool{}
	for _, row := range input.Models {
		if row.Model == "" || len(row.Model) > 128 || row.Model != strings.TrimSpace(row.Model) || seen[row.Model] {
			return fmt.Errorf("invalid or duplicate model ID")
		}
		seen[row.Model] = true
		if len(row.Prices) == 0 {
			return fmt.Errorf("%s: at least one reference price is required", row.Model)
		}
		for key, value := range row.Prices {
			if _, ok := officialPriceFields(&ModelMeta{})[key]; !ok {
				return fmt.Errorf("%s: unsupported reference price %s", row.Model, key)
			}
			if _, err := pricingtime.TokenPriceNano(value); err != nil {
				return fmt.Errorf("%s/%s: %w", row.Model, key, err)
			}
		}
		for key, value := range row.Limits {
			if (key != "context_length" && key != "max_input" && key != "max_output") || value < 0 || value > 1<<53-1 {
				return fmt.Errorf("%s: invalid model limit %s", row.Model, key)
			}
		}
	}
	return nil
}

// Preview and apply use the same projection; apply freezes the whole batch in
// one metadata revision and never writes billing options or channel abilities.
func ImportOfficialReferences(ctx context.Context, input OfficialImport, expected *int64) (*OfficialImportPreview, error) {
	if err := validateOfficialImport(input); err != nil {
		return nil, err
	}
	result := &OfficialImportPreview{Changes: []OfficialImportChange{}}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if expected != nil {
			if *expected < 0 || *expected >= maxModelMetadataRevision {
				return ErrInvalidModelMetadataRevision
			}
			lock := tx.Model(&ModelMetadataState{}).Where("id = 1 AND revision >= 0 AND revision < ?", maxModelMetadataRevision).UpdateColumn("revision", gorm.Expr("revision"))
			if lock.Error != nil {
				return lock.Error
			}
			if lock.RowsAffected != 1 {
				return ErrModelMetadataConflict
			}
		}
		var state ModelMetadataState
		if err := tx.First(&state, 1).Error; err != nil {
			return err
		}
		if expected != nil && *expected != state.Revision {
			return ErrModelMetadataConflict
		}
		result.Revision = state.Revision
		for _, row := range input.Models {
			var before ModelMeta
			if err := tx.Where("model = ?", row.Model).First(&before).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return fmt.Errorf("model %q must be registered before importing references", row.Model)
				}
				return err
			}
			after := before
			for key, value := range row.Prices {
				nano, _ := pricingtime.TokenPriceNano(value)
				price := float64(nano) / 1e9
				*officialPriceFields(&after)[key] = &price
			}
			for key, value := range row.Limits {
				switch key {
				case "context_length":
					after.ContextLength = value
				case "max_input":
					after.MaxInput = value
				case "max_output":
					after.MaxOutput = value
				}
			}
			if after.ContextLength > 0 && (after.MaxInput > after.ContextLength || after.MaxOutput > after.ContextLength) {
				return fmt.Errorf("%s: input/output limit exceeds context_length", row.Model)
			}
			source := OfficialReferenceRecord{SourceURL: input.SourceURL, Currency: input.Currency, Unit: input.Unit, Conditions: input.Conditions, RetrievedAt: input.RetrievedAt, Prices: row.Prices, Limits: row.Limits}
			if expected != nil {
				source.ImportedAt = time.Now().UTC().Format(time.RFC3339)
			}
			encoded, err := json.Marshal(source)
			if err != nil {
				return err
			}
			after.OfficialReference = string(encoded)
			result.Changes = append(result.Changes, OfficialImportChange{Model: row.Model, Before: before, After: after})
		}
		if expected == nil {
			return nil
		}
		for _, change := range result.Changes {
			var source OfficialReferenceRecord
			if err := json.Unmarshal([]byte(change.After.OfficialReference), &source); err != nil {
				return err
			}
			fields := []string{"official_reference"}
			for key := range source.Prices {
				fields = append(fields, key)
			}
			if err := lockManualEnrichmentFields(tx, change.Model, fields); err != nil {
				return err
			}
			if err := protectManualEnrichment(tx, &change.Before, &change.After); err != nil {
				return err
			}
			if err := tx.Save(&change.After).Error; err != nil {
				return err
			}
		}
		update := tx.Model(&ModelMetadataState{}).Where("id = 1 AND revision = ?", state.Revision).UpdateColumn("revision", state.Revision+1)
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected != 1 {
			return ErrModelMetadataConflict
		}
		result.Revision++
		return nil
	})
	return result, err
}

// Ordinary metadata edits cannot attach unverified import provenance. A manual
// reference/limit change clears it; unrelated edits retain the imported source.
func retainOfficialReference(tx *gorm.DB, meta *ModelMeta) error {
	var old ModelMeta
	if err := tx.Where("model = ?", meta.Model).First(&old).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			meta.OfficialReference = ""
			return nil
		}
		return err
	}
	meta.OfficialReference = ""
	if old.ContextLength != meta.ContextLength || old.MaxInput != meta.MaxInput || old.MaxOutput != meta.MaxOutput {
		return nil
	}
	for key, field := range officialPriceFields(&old) {
		other := officialPriceFields(meta)[key]
		if !reflect.DeepEqual(*field, *other) {
			return nil
		}
		if *other != nil && (math.IsNaN(**other) || math.IsInf(**other, 0)) {
			return fmt.Errorf("invalid reference price")
		}
	}
	meta.OfficialReference = old.OfficialReference
	return nil
}
