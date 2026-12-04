package model

import (
	"context"
	"math/big"
	"time"

	"gorm.io/gorm"
	"starhub/common"
)

type BillingBalancePoint struct {
	Date  string  `json:"date"`
	Exact *string `json:"exact"`
}

type BillingLatestCredit struct {
	Amount string `json:"amount"`
	Date   string `json:"date"`
}

type BillingOverview struct {
	Schema      string                `json:"schema"`
	UserID      int64                 `json:"user_id"`
	AmountUnit  string                `json:"amount_unit"`
	Revision    int64                 `json:"revision"`
	AsOf        int64                 `json:"as_of"`
	Month       string                `json:"month"`
	Series      []BillingBalancePoint `json:"series"`
	Credits     string                `json:"credits"`
	CreditCount int64                 `json:"creditCount"`
	Debits      string                `json:"debits"`
	Spent       string                `json:"spent"`
	Latest      *BillingLatestCredit  `json:"latest"`
	Days        *string               `json:"days"`
}

func billingFunding(kind string) bool {
	return kind != "opening" && kind != "reservation" && kind != "release" && kind != "consumption"
}

// ReadBillingOverview streams a coherent journal snapshot rather than capping
// the reporting window at the first page of transactions.
func ReadBillingOverview(ctx context.Context, userID int64) (*BillingOverview, error) {
	return readBillingOverview(ctx, userID, time.Now)
}

func readBillingOverview(ctx context.Context, userID int64, clock func() time.Time) (*BillingOverview, error) {
	var result *BillingOverview
	err := readSnapshot(DB.WithContext(ctx), func(tx *gorm.DB) error {
		var account MoneyAccount
		if err := tx.First(&account, "user_id = ?", userID).Error; err != nil {
			return err
		}
		// Capture time after establishing the read snapshot so concurrent postings
		// cannot appear newer than its reporting cutoff, including at UTC midnight.
		now := clock().UTC()
		today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
		month := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
		from := today.AddDate(0, 0, -29)
		weekStart := today.AddDate(0, 0, -7)
		horizon := min(from.Unix(), month.Unix(), weekStart.Unix())
		result = &BillingOverview{Schema: "billing_overview_v1", UserID: userID, AmountUnit: common.MoneyUnitNano, AsOf: now.Unix(), Month: month.Format("2006-01-02"), Series: make([]BillingBalancePoint, 30)}
		for i := range result.Series {
			result.Series[i].Date = from.AddDate(0, 0, i).Format("2006-01-02")
		}
		if account.Sequence < 1 {
			return ErrMoneyConflict
		}
		result.Revision = account.Sequence
		credits, debits, spent, week := new(big.Int), new(big.Int), new(big.Int), new(big.Int)
		rows, err := tx.Model(&MoneyEntry{}).Select("user_id,sequence,kind,created_at,available_delta_nano,reserved_delta_nano,spent_delta_nano,available_after_nano,reserved_after_nano,spent_after_nano").Where("user_id = ? AND sequence <= ?", userID, account.Sequence).Order("sequence DESC").Rows()
		if err != nil {
			return err
		}
		defer rows.Close()
		expected, lastTime, point := account.Sequence, now.Unix(), 29
		covered := false
		for rows.Next() {
			var entry MoneyEntry
			if err := tx.ScanRows(rows, &entry); err != nil {
				return err
			}
			if entry.UserID != userID || entry.Sequence != expected || entry.CreatedAt > lastTime || entry.CreatedAt <= 0 {
				return ErrMoneyConflict
			}
			if expected == account.Sequence && (entry.AvailableAfterNano != account.AvailableNano || entry.ReservedAfterNano != account.ReservedNano || entry.SpentAfterNano != account.SpentNano) {
				return ErrMoneyConflict
			}
			available, err := common.ParseNano(entry.AvailableAfterNano)
			if err != nil || available.Sign() < 0 {
				return ErrMoneyConflict
			}
			for point >= 0 && entry.CreatedAt < from.AddDate(0, 0, point+1).Unix() {
				value := entry.AvailableAfterNano
				result.Series[point].Exact = &value
				point--
			}
			if entry.CreatedAt < horizon {
				covered = true
				break
			}
			spentDelta, err := common.ParseNano(entry.SpentDeltaNano)
			if err != nil {
				return err
			}
			if entry.Kind != "opening" && entry.CreatedAt >= month.Unix() {
				spent.Add(spent, spentDelta)
			}
			if entry.Kind != "opening" && entry.CreatedAt >= weekStart.Unix() && entry.CreatedAt < today.Unix() {
				week.Add(week, spentDelta)
			}
			if billingFunding(entry.Kind) && entry.CreatedAt >= month.Unix() {
				availableDelta, err := common.ParseNano(entry.AvailableDeltaNano)
				if err != nil {
					return err
				}
				reservedDelta, err := common.ParseNano(entry.ReservedDeltaNano)
				if err != nil {
					return err
				}
				change := new(big.Int).Add(availableDelta, reservedDelta)
				if change.Sign() > 0 {
					credits.Add(credits, change)
					result.CreditCount++
				} else {
					debits.Add(debits, change)
				}
			}
			expected--
			lastTime = entry.CreatedAt
		}
		if err := rows.Err(); err != nil {
			return err
		}
		if err := rows.Close(); err != nil {
			return err
		}
		if !covered && expected != 0 {
			return ErrMoneyConflict
		}
		result.Credits, result.Debits, result.Spent = credits.String(), debits.String(), spent.String()
		if week.Sign() > 0 {
			balance, err := common.ParseNano(account.AvailableNano)
			if err != nil {
				return err
			}
			days := new(big.Int).Quo(new(big.Int).Mul(balance, big.NewInt(7)), week).String()
			result.Days = &days
		}
		// The most recent funding may precede the chart's reporting window.
		funding, err := tx.Model(&MoneyEntry{}).Select("created_at,available_delta_nano,reserved_delta_nano").Where("user_id = ? AND sequence <= ? AND kind NOT IN ?", userID, account.Sequence, []string{"opening", "reservation", "release", "consumption"}).Order("sequence DESC").Rows()
		if err != nil {
			return err
		}
		defer funding.Close()
		for funding.Next() {
			var entry MoneyEntry
			if err := tx.ScanRows(funding, &entry); err != nil {
				return err
			}
			a, err := common.ParseNano(entry.AvailableDeltaNano)
			if err != nil {
				return err
			}
			r, err := common.ParseNano(entry.ReservedDeltaNano)
			if err != nil {
				return err
			}
			amount := new(big.Int).Add(a, r)
			if amount.Sign() > 0 {
				result.Latest = &BillingLatestCredit{Amount: amount.String(), Date: time.Unix(entry.CreatedAt, 0).UTC().Format("2006-01-02")}
				break
			}
		}
		return funding.Err()
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}
