package model

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"gorm.io/gorm"
	"starhub/config"
)

var ErrInvalidGatewayOptions = errors.New("invalid gateway limits or version")

type GatewayOptions struct {
	Version int64          `json:"version"`
	Options []Option       `json:"options"`
	History []OptionChange `json:"history"`
}

func ReadGatewayOptions(ctx context.Context) (*GatewayOptions, error) {
	result := &GatewayOptions{History: []OptionChange{}}
	err := readSnapshot(DB.WithContext(ctx), func(tx *gorm.DB) error {
		var revision OptionRevision
		if err := tx.First(&revision, 1).Error; err != nil {
			return err
		}
		result.Version = revision.Version
		if revision.Version < 0 || revision.Version > 1<<53-1 {
			return ErrInvalidGatewayOptions
		}
		keys := config.GatewayOptionKeys()
		if err := tx.Where(productionQuote(tx, "key")+" IN ?", keys).Find(&result.Options).Error; err != nil {
			return err
		}
		for _, key := range keys {
			found := slices.ContainsFunc(result.Options, func(option Option) bool { return option.Key == key })
			if !found && config.IsConcurrencyOption(key) {
				value := "0"
				if key == config.OptionAccountConcurrencyLimit {
					value = "50"
				}
				result.Options = append(result.Options, Option{Key: key, Value: value})
			} else if !found && config.IsHardFailureOption(key) {
				value, err := config.SnapshotOption(key)
				if err != nil {
					return err
				}
				result.Options = append(result.Options, Option{Key: key, Value: value})
			} else if !found {
				return fmt.Errorf("gateway settings are incomplete")
			}
		}
		for _, option := range result.Options {
			if _, err := config.NormalizeOption(option.Key, option.Value); err != nil {
				return err
			}
		}
		if err := tx.Where(productionQuote(tx, "key")+" IN ?", keys).Order("version DESC").Limit(20).Find(&result.History).Error; err != nil {
			return err
		}
		if err := tx.First(&revision, 1).Error; err != nil {
			return err
		}
		if revision.Version != result.Version {
			return ErrOptionVersionConflict
		}
		return nil
	})
	return result, err
}

// Older four- and six-field clients leave newer settings untouched.
func SaveGatewayOptions(ctx context.Context, options []Option, actorID, expected int64) (int64, error) {
	keys := config.GatewayOptionKeys()
	if len(options) == 4 || len(options) == 6 {
		keys = keys[:len(options)]
	}
	if len(options) != len(keys) || expected < 0 || expected > (1<<53-1)-int64(len(keys)) {
		return 0, ErrInvalidGatewayOptions
	}
	values := make(map[string]string, len(options))
	for _, option := range options {
		if !slices.Contains(keys, option.Key) {
			return 0, ErrInvalidGatewayOptions
		}
		if _, found := values[option.Key]; found {
			return 0, ErrInvalidGatewayOptions
		}
		normalized, err := config.NormalizeOption(option.Key, option.Value)
		if err != nil {
			return 0, fmt.Errorf("%w: %s", ErrInvalidGatewayOptions, option.Key)
		}
		values[option.Key] = normalized
	}
	version := expected
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for _, key := range keys {
			var err error
			version, err = saveOptionTx(tx, key, values[key], actorID, version)
			if err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return version, nil
}
