package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"

	"gorm.io/gorm"
)

// History is append-only and commits with each accepted metadata transition.
type ModelEnrichmentHistory struct {
	ID         int64  `gorm:"primaryKey;autoIncrement" json:"id"`
	Model      string `gorm:"size:128;index" json:"model"`
	Generation string `gorm:"size:64;index" json:"-"`
	Event      string `gorm:"size:32" json:"event"`
	Before     string `gorm:"type:text" json:"before"`
	After      string `gorm:"type:text" json:"after"`
	Conflicts  string `gorm:"type:text" json:"conflicts"`
	CreatedAt  int64  `gorm:"autoCreateTime" json:"created_at"`
}

type ModelEnrichmentConflict struct {
	Field     string `json:"field"`
	Current   any    `json:"current"`
	Candidate any    `json:"candidate"`
}

func recordEnrichmentHistory(tx *gorm.DB, name, event string, before, after any, conflicts string) error {
	a, err := json.Marshal(before)
	if err != nil {
		return err
	}
	b, err := json.Marshal(after)
	if err != nil {
		return err
	}
	if string(a) == string(b) {
		return nil
	}
	var state ModelEnrichment
	if err := tx.Select("model", "generation").First(&state, "model = ?", name).Error; err != nil {
		return err
	}
	row := ModelEnrichmentHistory{Model: name, Generation: state.Generation, Event: event, Before: string(a), After: string(b), Conflicts: conflicts}
	return tx.Create(&row).Error
}

func migrateModelEnrichmentGenerations(db *gorm.DB) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var states []ModelEnrichment
		if err := tx.Select("model").Where("generation = '' OR generation IS NULL").Find(&states).Error; err != nil {
			return err
		}
		for _, state := range states {
			if err := tx.Model(&ModelEnrichment{}).Where("model = ? AND (generation = '' OR generation IS NULL)", state.Model).UpdateColumn("generation", uuid.NewString()).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func ReadModelEnrichmentHistory(ctx context.Context, name string, before int64) ([]ModelEnrichmentHistory, error) {
	if name == "" || len(name) > 128 || before < 0 {
		return nil, fmt.Errorf("invalid history scope")
	}
	rows := []ModelEnrichmentHistory{}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var state ModelEnrichment
		if err := tx.First(&state, "model = ?", name).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		} else if err != nil {
			return err
		}
		query := tx.Where("generation = ?", state.Generation)
		if state.Generation == "" {
			query = query.Where("model = ?", name)
		}
		if before > 0 {
			query = query.Where("id < ?", before)
		}
		return query.Order("id DESC").Limit(20).Find(&rows).Error
	})
	return rows, err
}
