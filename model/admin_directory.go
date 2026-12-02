package model

import (
	"context"
	"starhub/common"
	"time"

	"gorm.io/gorm"
)

type AdminDirectoryFact struct {
	MaskedPhone    string `json:"masked_phone"`
	MonthSpendNano string `json:"month_spend_nano"`
	KeyCount       int64  `json:"key_count"`
	LastCallAt     int64  `json:"last_call_at"`
	MonthFrom      int64  `json:"month_from"`
	MonthUntil     int64  `json:"month_until"`
}

// Read directory facts in batches; never return phone identities or token secrets.
func ReadAdminDirectoryFacts(ctx context.Context, now time.Time) (map[int64]AdminDirectoryFact, error) {
	now = now.UTC()
	from := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC).Unix()
	until := now.Unix() + 1
	facts := map[int64]AdminDirectoryFact{}
	get := func(id int64) AdminDirectoryFact {
		if fact, ok := facts[id]; ok {
			return fact
		}
		return AdminDirectoryFact{MonthSpendNano: "0", MonthFrom: from, MonthUntil: until}
	}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var phones []UserPhoneIdentity
		if err := tx.Select("user_id, phone_e164").Find(&phones).Error; err != nil {
			return err
		}
		for _, phone := range phones {
			fact := get(phone.UserID)
			fact.MaskedPhone = "****"
			if len(phone.PhoneE164) > 7 {
				fact.MaskedPhone = phone.PhoneE164[:3] + "****" + phone.PhoneE164[len(phone.PhoneE164)-4:]
			}
			facts[phone.UserID] = fact
		}
		var keys []struct{ UserID, Count int64 }
		if err := tx.Model(&Token{}).Select("user_id, COUNT(*) AS count").Group("user_id").Scan(&keys).Error; err != nil {
			return err
		}
		for _, row := range keys {
			fact := get(row.UserID)
			fact.KeyCount = row.Count
			facts[row.UserID] = fact
		}
		var calls []struct{ UserID, LastCallAt int64 }
		if err := tx.Model(&Log{}).Where("user_id > 0").Select("user_id, MAX(created_at) AS last_call_at").Group("user_id").Scan(&calls).Error; err != nil {
			return err
		}
		for _, row := range calls {
			fact := get(row.UserID)
			fact.LastCallAt = row.LastCallAt
			facts[row.UserID] = fact
		}
		rows, err := tx.Model(&Log{}).Where("user_id > 0 AND created_at >= ? AND created_at < ?", from, until).Select("user_id, quota, quota_remainder_nano").Rows()
		if err != nil {
			return err
		}
		defer rows.Close()
		totals := map[int64]*usageMoney{}
		for rows.Next() {
			var entry Log
			if err := tx.ScanRows(rows, &entry); err != nil {
				return err
			}
			if totals[entry.UserID] == nil {
				totals[entry.UserID] = &usageMoney{}
			}
			totals[entry.UserID].Charged.Add(&totals[entry.UserID].Charged, common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano))
		}
		if err := rows.Err(); err != nil {
			return err
		}
		for id, total := range totals {
			fact := get(id)
			fact.MonthSpendNano = total.Charged.String()
			facts[id] = fact
		}
		return nil
	})
	return facts, err
}
