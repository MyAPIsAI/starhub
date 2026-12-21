package model

import (
	"context"
	"math/big"
	"starhub/common"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

type AdminDirectoryFact struct {
	MaskedPhone     string `json:"masked_phone"`
	MonthSpendNano  string `json:"month_spend_nano"`
	KeyCount        int64  `json:"key_count"`
	EnabledKeyCount int64  `json:"enabled_key_count"`
	RequestCount    string `json:"request_count"`
	TotalTokens     string `json:"total_tokens"`
	LastCallAt      int64  `json:"last_call_at"`
	MonthFrom       int64  `json:"month_from"`
	MonthUntil      int64  `json:"month_until"`
}

// Read directory facts in batches; never return phone identities or token secrets.
func ReadAdminDirectoryFacts(ctx context.Context, now time.Time, owners ...int64) (map[int64]AdminDirectoryFact, error) {
	now = now.UTC()
	from := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC).Unix()
	until := now.Unix() + 1
	facts := map[int64]AdminDirectoryFact{}
	get := func(id int64) AdminDirectoryFact {
		if fact, ok := facts[id]; ok {
			return fact
		}
		return AdminDirectoryFact{MonthSpendNano: "0", RequestCount: "0", TotalTokens: "0", MonthFrom: from, MonthUntil: until}
	}
	for _, owner := range owners {
		if owner > 0 {
			facts[owner] = get(owner)
		}
	}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		scope := func(query *gorm.DB) *gorm.DB {
			if len(owners) > 0 {
				return query.Where("user_id IN ?", owners)
			}
			return query
		}
		var phones []UserPhoneIdentity
		if err := scope(tx.Model(&UserPhoneIdentity{})).Select("user_id, phone_e164").Find(&phones).Error; err != nil {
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
		var keys []struct{ UserID, Count, Enabled int64 }
		if err := scope(tx.Model(&Token{})).Select("user_id, COUNT(*) AS count, SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS enabled").Group("user_id").Scan(&keys).Error; err != nil {
			return err
		}
		for _, row := range keys {
			fact := get(row.UserID)
			fact.KeyCount = row.Count
			fact.EnabledKeyCount = row.Enabled
			facts[row.UserID] = fact
		}
		rows, err := scope(tx.Model(&Log{})).Where("user_id > 0").Select("user_id, created_at, prompt_tokens, completion_tokens, quota, quota_remainder_nano").Rows()
		if err != nil {
			return err
		}
		defer rows.Close()
		type directoryUsage struct {
			requests, tokens, monthSpend big.Int
			lastCall                     int64
		}
		totals := map[int64]*directoryUsage{}
		one := big.NewInt(1)
		for rows.Next() {
			var entry Log
			if err := tx.ScanRows(rows, &entry); err != nil {
				return err
			}
			if totals[entry.UserID] == nil {
				totals[entry.UserID] = &directoryUsage{}
			}
			total := totals[entry.UserID]
			total.requests.Add(&total.requests, one)
			total.tokens.Add(&total.tokens, big.NewInt(entry.PromptTokens))
			total.tokens.Add(&total.tokens, big.NewInt(entry.CompletionTokens))
			if entry.CreatedAt > total.lastCall {
				total.lastCall = entry.CreatedAt
			}
			if entry.CreatedAt >= from && entry.CreatedAt < until {
				total.monthSpend.Add(&total.monthSpend, common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano))
			}
		}
		if err := rows.Err(); err != nil {
			return err
		}
		for id, total := range totals {
			fact := get(id)
			fact.MonthSpendNano = total.monthSpend.String()
			fact.RequestCount = total.requests.String()
			fact.TotalTokens = total.tokens.String()
			fact.LastCallAt = total.lastCall
			facts[id] = fact
		}
		return nil
	})
	return facts, err
}

func ListDirectoryUsers(ctx context.Context, page, size int, status, search string, owner int64) ([]User, int64, error) {
	query := DB.WithContext(ctx).Model(&User{})
	if owner > 0 {
		query = query.Where("id = ?", owner)
	}
	if status != "" {
		query = query.Where("status = ?", status)
	}
	search = strings.ToLower(strings.Join(strings.Fields(search), ""))
	if search != "" {
		escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(search)
		id, _ := strconv.ParseInt(strings.TrimPrefix(search, "#"), 10, 64)
		query = query.Where("LOWER(username) LIKE ? ESCAPE '!' OR id = ? OR EXISTS (SELECT 1 FROM user_phone_identities p WHERE p.user_id = users.id AND SUBSTR(p.phone_e164, LENGTH(p.phone_e164) - 3) = ?)", "%"+escaped+"%", id, search)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var users []User
	err := query.Order("id ASC").Offset((page - 1) * size).Limit(size).Find(&users).Error
	return users, total, err
}
