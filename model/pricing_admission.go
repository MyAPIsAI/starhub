package model

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"starhub/setting"
)

var ErrPricingNotReady = errors.New("model pricing is not ready; retry after configuration synchronization")

type PricingRequirement struct {
	Model   string
	Version int64
}

// EnsureModelPricing refreshes a lagging process before it captures new prices.
// Admission checks the captured versions again under the database writer lock.
func EnsureModelPricing(ctx context.Context, names []string) error {
	if DB == nil {
		return ErrPricingNotReady
	}
	var required int64
	if err := DB.WithContext(ctx).Model(&ModelIdentifierChange{}).Where("new_model IN ?", names).Select("COALESCE(MAX(pricing_version), 0)").Scan(&required).Error; err != nil {
		return ErrPricingNotReady
	}
	if setting.CurrentPricingVersion() < required {
		_ = LoadOptionsToSettings()
	}
	policies, err := videoPoliciesTx(DB.WithContext(ctx))
	if err != nil {
		return ErrPricingNotReady
	}
	for _, name := range names {
		required = max(required, policies[name].Revision)
	}
	if setting.CurrentPricingVersion() < required {
		_ = LoadOptionsToSettings()
	}
	if setting.CurrentPricingVersion() < required {
		return ErrPricingNotReady
	}
	return nil
}

func validatePricingAdmission(tx *gorm.DB, requirements []PricingRequirement) error {
	policies, err := videoPoliciesTx(tx)
	if err != nil {
		return ErrPricingNotReady
	}
	for _, requirement := range requirements {
		if requirement.Version < policies[requirement.Model].Revision {
			return ErrPricingNotReady
		}
		if requirement.Model == "" || requirement.Version < 0 {
			return ErrPricingNotReady
		}
		// An unknown target cannot be admitted before a concurrent migration
		// publishes its identity and required tariff version in the same commit.
		var registered, abilities int64
		if err := tx.Model(&ModelMeta{}).Where("model = ?", requirement.Model).Count(&registered).Error; err != nil {
			return ErrPricingNotReady
		}
		if registered == 0 {
			if err := tx.Model(&Ability{}).Where("model = ?", requirement.Model).Count(&abilities).Error; err != nil {
				return ErrPricingNotReady
			}
			if abilities == 0 {
				return ErrNoChannel
			}
		}
		var required int64
		if err := tx.Model(&ModelIdentifierChange{}).Where("new_model = ?", requirement.Model).Select("COALESCE(MAX(pricing_version), 0)").Scan(&required).Error; err != nil {
			return ErrPricingNotReady
		}
		if requirement.Version < required {
			return ErrPricingNotReady
		}
	}
	return nil
}

// ReservePricedQuota fences the captured prices and the money movement in one
// transaction. Identifier migrations acquire the same option revision lock.
func ReservePricedQuota(userID, tokenID int64, unlimited bool, amount int64, requirements []PricingRequirement, admissionID ...string) error {
	if len(requirements) == 0 {
		return ErrPricingNotReady
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := lockOptionRevisionTx(tx); err != nil {
			return ErrPricingNotReady
		}
		if err := validatePricingAdmission(tx, requirements); err != nil {
			return err
		}
		if amount <= 0 {
			return nil
		}
		return reserveQuota(tx, userID, tokenID, unlimited, amount, admissionID...)
	})
}
