package model

import (
	"context"
	"database/sql"
	"errors"
	"gorm.io/gorm"
	"math/big"
	"sort"
	"starhub/common"
	"strconv"
)

type BusinessRank struct {
	UserID     int64  `json:"user_id"`
	Username   string `json:"username"`
	AmountNano string `json:"amount_nano"`
	amount     big.Int
}
type BusinessReport struct {
	From                      int64          `json:"from"`
	Until                     int64          `json:"until"`
	ActiveAccounts            int64          `json:"active_accounts"`
	NewAccounts               int64          `json:"new_accounts"`
	ConsumingAccounts         int64          `json:"consuming_accounts"`
	VerifiedPayingAccounts    *int64         `json:"verified_paying_accounts"`
	VerifiedPaymentsAvailable bool           `json:"verified_payments_available"`
	CollectedNano             string         `json:"collected_nano"`
	RechargeNano              string         `json:"recharge_nano"`
	RechargingAccounts        int64          `json:"recharging_accounts"`
	Rankings                  []BusinessRank `json:"rankings"`
	Usage                     BusinessUsage  `json:"usage"`
}

func ReadBusinessReport(ctx context.Context, from, until int64) (*BusinessReport, error) {
	if from < 0 || until <= from || until-from > 31*86400 {
		return nil, errors.New("invalid business report window")
	}
	result := &BusinessReport{From: from, Until: until, Rankings: []BusinessRank{}}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&Log{}).Where("created_at >= ? AND created_at < ? AND user_id > 0", from, until).Distinct("user_id").Count(&result.ActiveAccounts).Error; err != nil {
			return err
		}
		if err := tx.Model(&User{}).Where("created_at >= ? AND created_at < ?", from, until).Count(&result.NewAccounts).Error; err != nil {
			return err
		}
		money, err := readGroupedLogMoney(tx.Model(&Log{}).Where("created_at >= ? AND created_at < ? AND user_id > 0", from, until), "user_id")
		if err != nil {
			return err
		}
		total := new(big.Int)
		for key, amount := range money {
			total.Add(total, &amount.Charged)
			if amount.Charged.Sign() <= 0 {
				continue
			}
			id, err := strconv.ParseInt(key, 10, 64)
			if err != nil {
				return err
			}
			result.ConsumingAccounts++
			result.Rankings = append(result.Rankings, BusinessRank{UserID: id, AmountNano: amount.Charged.String(), amount: amount.Charged})
		}
		result.CollectedNano = total.String()
		sort.Slice(result.Rankings, func(i, j int) bool {
			a, b := &result.Rankings[i], &result.Rankings[j]
			cmp := a.amount.Cmp(&b.amount)
			if cmp == 0 {
				return a.UserID < b.UserID
			}
			return cmp > 0
		})
		result.Rankings = result.Rankings[:min(20, len(result.Rankings))]
		if len(result.Rankings) > 0 {
			ids := make([]int64, 0, len(result.Rankings))
			for _, row := range result.Rankings {
				ids = append(ids, row.UserID)
			}
			var users []User
			if err := tx.Select("id, username").Where("id IN ?", ids).Find(&users).Error; err != nil {
				return err
			}
			names := map[int64]string{}
			for _, user := range users {
				names[user.ID] = user.Username
			}
			for i := range result.Rankings {
				result.Rankings[i].Username = names[result.Rankings[i].UserID]
			}
		}
		if err := readBusinessRecharges(tx, from, until, result); err != nil {
			return err
		}
		return readBusinessUsage(tx, from, until, &result.Usage)
	})
	return result, err
}

// Count posted prepaid credits, not payment attempts, opening balances, gifts,
// affiliate rebates, or released reservations. This does not certify cash payments.
func readBusinessRecharges(tx *gorm.DB, from, until int64, result *BusinessReport) error {
	total := new(big.Int)
	var lastUser int64
	err := readFinanceRows(tx.Model(&MoneyEntry{}).
		Select("user_id, available_delta_nano, reserved_delta_nano").
		Where("created_at >= ? AND created_at < ? AND user_id > 0", from, until).
		Where("(kind = ? AND funding_source = ?) OR (kind = ? AND funding_source = ?) OR (kind = ? AND funding_source = ?)",
			"redemption", "redemption", "admin_credit", "administrator_grant", "admin_adjustment", "administrator").
		Order("user_id"), func(rows *sql.Rows) error {
		var userID int64
		var availableRaw, reservedRaw string
		if err := rows.Scan(&userID, &availableRaw, &reservedRaw); err != nil {
			return err
		}
		available, err := common.ParseNano(availableRaw)
		if err != nil {
			return err
		}
		reserved, err := common.ParseNano(reservedRaw)
		if err != nil {
			return err
		}
		amount := new(big.Int).Add(available, reserved)
		if amount.Sign() > 0 {
			total.Add(total, amount)
			if userID != lastUser {
				result.RechargingAccounts++
				lastUser = userID
			}
		}
		return nil
	})
	result.RechargeNano = total.String()
	return err
}
