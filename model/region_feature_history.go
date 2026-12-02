package model

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrRegionFeatureConflict = errors.New("region profile was modified by another admin; reload and retry")

var RegionFeatureKeys = []string{"registration", "password_login", "sms", "email", "payments", "relay", "smart_routing"}

type RegionFeatureRevision struct {
	ProfileID    string `gorm:"primaryKey;size:64" json:"profile_id"`
	Revision     int64  `gorm:"primaryKey" json:"revision"`
	FeatureFlags string `gorm:"type:text;not null" json:"feature_flags"`
	ActorID      int64  `json:"actor_id,string"`
	CreatedAt    int64  `gorm:"autoCreateTime:false" json:"created_at"`
	Kind         string `json:"kind"`
}

func ReadRegionFeatureHistory(ctx context.Context, id string) ([]RegionFeatureRevision, error) {
	var rows []RegionFeatureRevision
	err := DB.WithContext(ctx).Where("profile_id = ?", id).Order("revision DESC").Limit(20).Find(&rows).Error
	return rows, err
}

func recordRegionRevision(tx *gorm.DB, previous *RegionProfile, next *RegionProfile, actor int64, kind string) error {
	if previous != nil {
		baseline := RegionFeatureRevision{ProfileID: previous.ID, Revision: previous.Revision, FeatureFlags: previous.FeatureFlags, CreatedAt: previous.UpdatedAt, Kind: "observed"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&baseline).Error; err != nil {
			return err
		}
	}
	row := RegionFeatureRevision{ProfileID: next.ID, Revision: next.Revision, FeatureFlags: next.FeatureFlags, ActorID: actor, CreatedAt: next.UpdatedAt, Kind: kind}
	return tx.Create(&row).Error
}

// SaveActiveRegionFeatures updates only supported feature keys and preserves every other field.
func SaveActiveRegionFeatures(ctx context.Context, expectedID string, expected int64, patch map[string]bool, actor int64) (*RegionProfile, error) {
	if expectedID == "" || expectedID != ActiveRegionID() {
		return nil, ErrRegionFeatureConflict
	}
	if expected < 0 || len(patch) == 0 || len(patch) > len(RegionFeatureKeys) {
		return nil, errors.New("a revision and supported feature changes are required")
	}
	for key := range patch {
		found := false
		for _, allowed := range RegionFeatureKeys {
			found = found || key == allowed
		}
		if !found {
			return nil, errors.New("unsupported region feature")
		}
	}
	var result RegionProfile
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&result, "id = ?", expectedID).Error; err != nil {
			return err
		}
		if result.Revision != expected {
			return ErrRegionFeatureConflict
		}
		if !result.Enabled {
			return errors.New("active region profile is disabled")
		}
		var flags map[string]bool
		if json.Unmarshal([]byte(result.FeatureFlags), &flags) != nil || flags == nil {
			return errors.New("invalid saved feature flags")
		}
		changed := false
		for key, value := range patch {
			current, exists := flags[key]
			if !exists {
				current = true
			}
			changed = changed || current != value
			flags[key] = value
		}
		if !changed {
			return errors.New("no effective feature changes")
		}
		previous := result
		encoded, err := json.Marshal(flags)
		if err != nil {
			return err
		}
		now := time.Now().Unix()
		update := tx.Model(&RegionProfile{}).Where("id = ? AND revision = ?", result.ID, expected).Updates(map[string]any{"feature_flags": string(encoded), "revision": expected + 1, "updated_at": now})
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected != 1 {
			return ErrRegionFeatureConflict
		}
		result.FeatureFlags, result.Revision, result.UpdatedAt = string(encoded), expected+1, now
		return recordRegionRevision(tx, &previous, &result, actor, "features")
	})
	return &result, err
}
