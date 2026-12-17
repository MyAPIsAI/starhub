package model

import (
	"errors"
	"gorm.io/gorm"
	"math/big"
	"starhub/common"
	"time"
)

var ErrQuotaConflict = errors.New("quota changed since the record was read")

// updateFieldsWithQuota compares and updates in one SQL statement so a
// stale form cannot overwrite concurrent consumption or redemption.
func updateFieldsWithQuota(entity any, id int64, fields map[string]any, column string, expected *int64) error {
	q := DB.Model(entity).Where("id = ?", id)
	if _, changed := fields[column]; changed {
		if expected == nil {
			return ErrQuotaConflict
		}
		q = q.Where(column+" = ?", *expected)
	}
	res := q.Updates(fields)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrQuotaConflict
	}
	return nil
}

func UpdateUserFieldsWithQuota(id int64, fields map[string]any, expected *int64) error {
	if _, changed := fields["quota"]; !changed {
		_, password := fields["password"]
		_, email := fields["email"]
		if password || email {
			return updateUserSecurityFields(id, fields)
		}
		return updateFieldsWithQuota(&User{}, id, fields, "quota", expected)
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		user, account, err := lockMoneyUser(tx, id)
		if err != nil {
			return err
		}
		if expected == nil || user.Quota != *expected {
			return ErrQuotaConflict
		}
		next, ok := fields["quota"].(int64)
		if value, isInt := fields["quota"].(int); isInt {
			next, ok = int64(value), true
			fields["quota"] = next
		}
		if !ok || next < 0 {
			return ErrQuotaConflict
		}
		before := common.QuotaMoney(user.Quota, user.QuotaRemainderNano)
		after := common.QuotaMoney(next, user.QuotaRemainderNano)
		delta := new(big.Int).Sub(after, before)
		fields["quota_remainder_nano"] = user.QuotaRemainderNano
		if err := queueSecurityNotifications(tx, user, fields); err != nil {
			return err
		}
		if err := tx.Model(&User{}).Where("id = ? AND quota = ?", id, *expected).Updates(fields).Error; err != nil {
			return err
		}
		operation := legacyMoneyOperation("legacy_adjustment", "", next)
		receipt, err := createFundingReceipt(tx, id, operation, "system_quota", delta, 0)
		if err != nil {
			return err
		}
		_, err = recordMoneyMovement(tx, account, moneyMovement{Day: receipt.BusinessDaySnapshot, Available: delta, Kind: "legacy_adjustment", OperationID: operation, Reason: "Guarded legacy quota replacement", FundingSource: "system_quota"})
		return err
	})
}

func UpdateTokenFieldsWithQuota(id int64, fields map[string]any, expected *int64, expectedNano ...string) error {
	if err := NormalizeTokenMoneyFields(fields); err != nil {
		return err
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&Token{}).Where("id = ?", id).UpdateColumn("id", gorm.Expr("id")).Error; err != nil {
			return err
		}
		var token Token
		if err := tx.First(&token, id).Error; err != nil {
			return err
		}
		if err := validateTokenPolicy(tx, &token, fields, false, nil); err != nil {
			return err
		}
		if _, changed := fields["remain_quota"]; changed {
			if len(expectedNano) > 0 {
				exact, err := common.ParseNano(expectedNano[0])
				if err != nil || common.QuotaMoney(token.RemainQuota, token.RemainQuotaRemainderNano).Cmp(exact) != 0 {
					return ErrQuotaConflict
				}
			} else if expected == nil || token.RemainQuota != *expected {
				return ErrQuotaConflict
			}
			if _, exact := fields["remain_quota_remainder_nano"]; !exact {
				fields["remain_quota_remainder_nano"] = token.RemainQuotaRemainderNano
			}
		}
		if err := configureTokenPeriod(tx, &token, fields, time.Now()); err != nil {
			return err
		}
		fields["revision"] = gorm.Expr("revision + 1")
		return tx.Model(&Token{}).Where("id = ?", id).Updates(fields).Error
	})
}
