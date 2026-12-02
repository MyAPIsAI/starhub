package model

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"math/big"
)

var ErrGroupRoutingConflict = errors.New("service group or routing policy changed; reload and retry")

func SaveRoutingGroupPolicyIfRevision(ctx context.Context, p RoutingGroupPolicy, expectedID, expected int64) (*RoutingGroupPolicy, error) {
	ratio, ok := new(big.Rat).SetString(p.MaxResourceRatio)
	if !ok || ratio.Sign() < 0 || ratio.Cmp(big.NewRat(100, 1)) > 0 || qualityRank(p.MinimumQuality) == 0 || expectedID <= 0 || expected < 0 || expected >= maxSLARevision || (p.PriceTier != nil && (*p.PriceTier < 0 || *p.PriceTier > 1000000)) {
		return nil, errors.New("invalid routing group policy")
	}
	if !p.RequireScored {
		p.PriceTier = nil
		p.MaxResourceRatio = "1"
		p.MinimumQuality = "S2"
	}
	p.GroupRecordID = expectedID
	p.Revision = expected + 1
	p.RevisionGuard = true
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var group ServiceGroupConfig
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&group, "group_id = ?", p.GroupID).Error; err != nil {
			return err
		}
		if group.ID != expectedID {
			return ErrGroupRoutingConflict
		}
		var stored RoutingGroupPolicy
		err := tx.First(&stored, "group_id = ?", p.GroupID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if expected != 0 {
				return ErrGroupRoutingConflict
			}
			result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&p)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrGroupRoutingConflict
			}
			return nil
		}
		if err != nil {
			return err
		}
		result := tx.Model(&RoutingGroupPolicy{}).Where("group_id = ? AND revision = ?", p.GroupID, expected).Updates(map[string]any{"revision": p.Revision, "group_record_id": expectedID, "price_tier": p.PriceTier, "max_resource_ratio": p.MaxResourceRatio, "minimum_quality": p.MinimumQuality, "require_scored": p.RequireScored})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrGroupRoutingConflict
		}
		return nil
	})
	return &p, err
}

func AnyGroupRequiresScored(groups []string) (bool, error) {
	var count int64
	err := DB.Table("routing_group_policies p").Joins("JOIN service_group_configs g ON g.group_id = p.group_id AND g.id = p.group_record_id").Where("p.group_id IN ? AND p.require_scored = ?", groups, true).Count(&count).Error
	return count > 0, err
}
