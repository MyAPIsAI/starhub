package model

import (
	"errors"
	"math/big"
	"sort"
	"starhub/common"
	"time"

	"gorm.io/gorm"
)

type BusinessAmount struct {
	Value      string `json:"value"`
	AmountNano string `json:"amount_nano"`
}

type BusinessTrend struct {
	Day        string `json:"day"`
	Group      string `json:"group"`
	AmountNano string `json:"amount_nano"`
}

type BusinessUsage struct {
	Requests  int64            `json:"requests"`
	Success   int64            `json:"success"`
	Failed    int64            `json:"failed"`
	Cancelled int64            `json:"cancelled"`
	Trend     []BusinessTrend  `json:"trend"`
	Groups    []BusinessAmount `json:"groups"`
	Vendors   []BusinessAmount `json:"vendors"`
	CallTypes []BusinessAmount `json:"call_types"`
	Models    []BusinessAmount `json:"models"`
}

// Aggregate historical snapshots without joining today's catalog or exposing raw logs.
func readBusinessUsage(tx *gorm.DB, from, until int64, result *BusinessUsage) error {
	rows, err := tx.Model(&Log{}).Where("created_at >= ? AND created_at < ? AND user_id > 0", from, until).
		Select("created_at, status, request_group, actual_vendor, call_type, model, quota, quota_remainder_nano").Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	groups, vendors, types, models := map[string]*big.Int{}, map[string]*big.Int{}, map[string]*big.Int{}, map[string]*big.Int{}
	type trendKey struct{ day, group string }
	trend := map[trendKey]*big.Int{}
	for rows.Next() {
		var entry Log
		if err := tx.ScanRows(rows, &entry); err != nil {
			return err
		}
		result.Requests++
		switch entry.Status {
		case 1:
			result.Success++
		case 2:
			result.Failed++
		case 3:
			result.Cancelled++
		}
		amount := common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano)
		for _, dimension := range []struct {
			values map[string]*big.Int
			key    string
		}{{groups, entry.RequestGroup}, {vendors, entry.ActualVendor}, {types, entry.CallType}, {models, entry.Model}} {
			if dimension.values[dimension.key] == nil {
				if len(dimension.values) >= 10000 {
					return errors.New("too many business report groups")
				}
				dimension.values[dimension.key] = new(big.Int)
			}
			dimension.values[dimension.key].Add(dimension.values[dimension.key], amount)
		}
		key := trendKey{time.Unix(entry.CreatedAt, 0).UTC().Format("2006-01-02"), entry.RequestGroup}
		if trend[key] == nil {
			if len(trend) >= 10000 {
				return errors.New("too many business trend groups")
			}
			trend[key] = new(big.Int)
		}
		trend[key].Add(trend[key], amount)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	finish := func(values map[string]*big.Int) []BusinessAmount {
		items := make([]BusinessAmount, 0, len(values))
		for value, amount := range values {
			items = append(items, BusinessAmount{Value: value, AmountNano: amount.String()})
		}
		sort.Slice(items, func(i, j int) bool {
			cmp := values[items[i].Value].Cmp(values[items[j].Value])
			if cmp == 0 {
				return items[i].Value < items[j].Value
			}
			return cmp > 0
		})
		return items
	}
	result.Groups, result.Vendors, result.CallTypes, result.Models = finish(groups), finish(vendors), finish(types), finish(models)
	result.Trend = make([]BusinessTrend, 0, len(trend))
	for key, amount := range trend {
		result.Trend = append(result.Trend, BusinessTrend{Day: key.day, Group: key.group, AmountNano: amount.String()})
	}
	sort.Slice(result.Trend, func(i, j int) bool {
		a, b := result.Trend[i], result.Trend[j]
		if a.Day == b.Day {
			return a.Group < b.Group
		}
		return a.Day < b.Day
	})
	return nil
}
