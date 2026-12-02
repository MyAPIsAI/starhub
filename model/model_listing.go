package model

import (
	"context"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrModelListingConflict = errors.New("model listing changed; reload and retry")

// Listing state survives metadata deletion and never changes channel or billing configuration.
type ModelListing struct {
	Model     string `gorm:"primaryKey;size:128" json:"model"`
	Listed    bool   `gorm:"not null" json:"listed"`
	Revision  int64  `gorm:"not null" json:"revision"`
	UpdatedAt int64  `json:"updated_at"`
}

func ReadModelListings(ctx context.Context) ([]ModelListing, error) {
	rows := []ModelListing{}
	err := DB.WithContext(ctx).Order("model").Limit(MaxExportRows + 1).Find(&rows).Error
	if len(rows) > MaxExportRows {
		return nil, ErrExportTooLarge
	}
	return rows, err
}

func ModelListed(ctx context.Context, name string) (bool, error) {
	var row ModelListing
	err := DB.WithContext(ctx).First(&row, "model = ?", name).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return true, nil
	}
	return row.Listed, err
}

func SaveModelListing(ctx context.Context, name string, listed bool, expected int64) (*ModelListing, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 128 || expected < 0 || expected >= maxModelMetadataRevision {
		return nil, errors.New("invalid model listing")
	}
	row := ModelListing{Model: name, Listed: listed, Revision: expected + 1, UpdatedAt: time.Now().Unix()}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing ModelListing
		err := tx.First(&existing, "model = ?", name).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if expected != 0 {
				return ErrModelListingConflict
			}
			var known int64
			if err := tx.Model(&ModelMeta{}).Where("model = ?", name).Count(&known).Error; err != nil {
				return err
			}
			if known == 0 {
				if err := tx.Model(&Ability{}).Where("model = ?", name).Count(&known).Error; err != nil {
					return err
				}
			}
			if known == 0 {
				return errors.New("model is not configured")
			}
			result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrModelListingConflict
			}
			return nil
		}
		if err != nil {
			return err
		}
		result := tx.Model(&ModelListing{}).Where("model = ? AND revision = ?", name, expected).Updates(map[string]any{"listed": listed, "revision": row.Revision, "updated_at": row.UpdatedAt})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrModelListingConflict
		}
		return nil
	})
	return &row, err
}
