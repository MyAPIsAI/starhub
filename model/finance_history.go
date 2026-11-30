package model

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"math/big"
	"sort"
	"starhub/common"
	"time"
)

type HistoricalBalance struct {
	Sequence      int64  `json:"sequence"`
	AvailableNano string `json:"available_nano"`
	ReservedNano  string `json:"reserved_nano"`
	SpentNano     string `json:"spent_nano"`
}
type FinanceHistoryDay struct {
	Cutoff              int64              `json:"cutoff"`
	Date                string             `json:"date"`
	Opening             *HistoricalBalance `json:"opening"`
	Closing             *HistoricalBalance `json:"closing"`
	AvailableChangeNano string             `json:"available_change_nano"`
	ReservedChangeNano  string             `json:"reserved_change_nano"`
	SpentChangeNano     string             `json:"spent_change_nano"`
	Entries             int                `json:"entries"`
}
type FinanceHistory struct {
	UserID                int64                  `json:"user_id"`
	From                  int64                  `json:"from"`
	Until                 int64                  `json:"until"`
	ReadAt                int64                  `json:"read_at"`
	LedgerAvailable       bool                   `json:"ledger_available"`
	CurrentLedgerVerified bool                   `json:"current_ledger_verified"`
	ChronologyVerified    bool                   `json:"chronology_verified"`
	CurrentSequence       int64                  `json:"current_sequence"`
	Days                  []FinanceHistoryDay    `json:"days"`
	Reconciliations       []ReconciliationRecord `json:"reconciliations"`
	Entries               []MoneyEntry           `json:"entries"`
	EntriesTotal          int                    `json:"entries_total"`
	EntriesTruncated      bool                   `json:"entries_truncated"`
}

// ReadFinanceHistory does not initialize wallets or run reconciliation writes.
// Posting-time balances and admission-day reconciliation remain separate facts.
func ReadFinanceHistory(ctx context.Context, userID, from, until int64) (*FinanceHistory, error) {
	if userID <= 0 || from < 0 || from%86400 != 0 || until%86400 != 0 || until <= from || until-from > 31*86400 || until > (time.Now().UTC().Unix()/86400+1)*86400 {
		return nil, errors.New("invalid finance history window")
	}
	result := &FinanceHistory{UserID: userID, From: from, Until: until, ReadAt: time.Now().Unix(), ChronologyVerified: true, Days: []FinanceHistoryDay{}, Reconciliations: []ReconciliationRecord{}, Entries: []MoneyEntry{}}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var user User
		if err := tx.Select("id").First(&user, userID).Error; err != nil {
			return err
		}
		result.ReadAt = time.Now().Unix()
		var head MoneyAccount
		err := tx.First(&head, "user_id = ?", userID).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err == nil {
			result.LedgerAvailable = true
			result.CurrentSequence = head.Sequence
			err = verifyMoneyLedger(tx, userID)
			if err != nil && !errors.Is(err, ErrMoneyConflict) {
				return err
			}
			result.CurrentLedgerVerified = err == nil
		}
		var previous *HistoricalBalance
		var lastTime int64
		rows, err := tx.Model(&MoneyEntry{}).Where("user_id = ?", userID).Order("sequence").Rows()
		if err != nil {
			return err
		}
		for rows.Next() {
			var entry MoneyEntry
			if err := tx.ScanRows(rows, &entry); err != nil {
				rows.Close()
				return err
			}
			for _, raw := range []string{entry.AvailableDeltaNano, entry.ReservedDeltaNano, entry.SpentDeltaNano, entry.AvailableAfterNano, entry.ReservedAfterNano, entry.SpentAfterNano} {
				if _, err := common.ParseNano(raw); err != nil {
					rows.Close()
					return err
				}
			}
			if entry.CreatedAt < lastTime || entry.CreatedAt <= 0 || entry.CreatedAt > result.ReadAt {
				result.ChronologyVerified = false
			}
			lastTime = entry.CreatedAt
			if entry.CreatedAt < from {
				previous = &HistoricalBalance{entry.Sequence, entry.AvailableAfterNano, entry.ReservedAfterNano, entry.SpentAfterNano}
			}
			if entry.CreatedAt >= from && entry.CreatedAt < min(until, result.ReadAt+1) {
				if len(result.Entries) >= MaxExportRows {
					rows.Close()
					return ErrExportTooLarge
				}
				result.Entries = append(result.Entries, entry)
			}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		if err := rows.Close(); err != nil {
			return err
		}
		if !result.ChronologyVerified {
			sort.Slice(result.Entries, func(i, j int) bool { return result.Entries[i].CreatedAt < result.Entries[j].CreatedAt })
		}
		index := 0
		for start := from; start < until; start += 86400 {
			day := FinanceHistoryDay{Cutoff: min(start+86400, result.ReadAt+1), Date: time.Unix(start, 0).UTC().Format("2006-01-02"), Opening: previous}
			sums := []*big.Int{new(big.Int), new(big.Int), new(big.Int)}
			for index < len(result.Entries) && result.Entries[index].CreatedAt < start+86400 {
				entry := result.Entries[index]
				index++
				day.Entries++
				for i, raw := range []string{entry.AvailableDeltaNano, entry.ReservedDeltaNano, entry.SpentDeltaNano} {
					value, err := common.ParseNano(raw)
					if err != nil {
						return err
					}
					sums[i].Add(sums[i], value)
				}
				previous = &HistoricalBalance{entry.Sequence, entry.AvailableAfterNano, entry.ReservedAfterNano, entry.SpentAfterNano}
			}
			day.Closing = previous
			day.AvailableChangeNano = sums[0].String()
			day.ReservedChangeNano = sums[1].String()
			day.SpentChangeNano = sums[2].String()
			if !result.LedgerAvailable || !result.ChronologyVerified {
				day.Opening = nil
				day.Closing = nil
			}
			result.Days = append(result.Days, day)
		}
		result.EntriesTotal = len(result.Entries)
		// Calendar boundaries are immutable; intersect the requested UTC window.
		if err := tx.Where("user_id = ? AND business_start < ? AND business_end > ?", userID, until, from).Order("business_start, report_key").Limit(MaxExportRows + 1).Find(&result.Reconciliations).Error; err != nil {
			return err
		}
		if len(result.Reconciliations) > MaxExportRows {
			return ErrExportTooLarge
		}
		return nil
	})
	return result, err
}
