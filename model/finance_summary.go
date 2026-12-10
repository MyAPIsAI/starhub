package model

import (
	"context"
	"database/sql"
	"errors"
	"math/big"

	"gorm.io/gorm"
	"starhub/common"
)

// FinanceSummary keeps the two existing accounting systems separate. Money
// travels as decimal integer strings, including totals exceeding int64.
type FinanceSummary struct {
	APIAvailableNano           string `json:"api_available_nano"`
	APIRecordedReservedNano    string `json:"api_recorded_reserved_nano"`
	APILifetimeSpentNano       string `json:"api_lifetime_spent_nano"`
	CanonicalMoneyAccounts     int64  `json:"canonical_money_accounts"`
	VerifiedPaymentsAvailable  bool   `json:"verified_payments_available"`
	Since                      int64  `json:"since"`
	Until                      int64  `json:"until"`
	WalletBalanceNano          string `json:"wallet_balance_nano"`
	PaidRechargeNano           string `json:"paid_recharge_nano"`
	PaidRechargeCount          int64  `json:"paid_recharge_count"`
	PaidOrdersWithoutTimestamp int64  `json:"paid_orders_without_timestamp"`
	LedgerCreditsNano          string `json:"ledger_credits_nano"`
	LedgerDebitsNano           string `json:"ledger_debits_nano"`
	APICollectedNano           string `json:"api_collected_nano"`
	APIUnfundedNano            string `json:"api_unfunded_nano"`
	APIRequestCount            int64  `json:"api_request_count"`
	APISuccessCount            int64  `json:"api_success_count"`
	APIFailedCount             int64  `json:"api_failed_count"`
	APICancelledCount          int64  `json:"api_cancelled_count"`
	WalletAndAPIQuotaLinked    bool   `json:"wallet_and_api_quota_linked"`
}

func readFinanceRows(query *gorm.DB, consume func(*sql.Rows) error) error {
	rows, err := query.Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := consume(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

// ReadFinanceSummary takes one SQLite read snapshot, without creating wallets,
// expiring orders, or changing the underlying accounting state.
func ReadFinanceSummary(ctx context.Context, since, until int64) (*FinanceSummary, error) {
	if since <= 0 || until <= since {
		return nil, errors.New("invalid finance summary time window")
	}
	result := &FinanceSummary{Since: since, Until: until}
	var wallet, paid, credits, debits, collected, unfunded, operand, apiAvailable, apiReserved, apiSpent big.Int
	err := readSnapshot(DB.WithContext(ctx), func(tx *gorm.DB) error {
		if err := readFinanceRows(tx.Model(&Wallet{}).Select("balance"), func(rows *sql.Rows) error {
			var amount int64
			if err := rows.Scan(&amount); err != nil {
				return err
			}
			operand.SetInt64(amount)
			wallet.Add(&wallet, &operand)
			return nil
		}); err != nil {
			return err
		}
		if err := readFinanceRows(tx.Model(&RechargeOrder{}).Select("amount").Where("status = ? AND paid_at >= ? AND paid_at < ?", RechargePaid, since, until), func(rows *sql.Rows) error {
			var amount int64
			if err := rows.Scan(&amount); err != nil {
				return err
			}
			operand.SetInt64(amount)
			paid.Add(&paid, &operand)
			result.PaidRechargeCount++
			return nil
		}); err != nil {
			return err
		}
		if err := tx.Model(&RechargeOrder{}).Where("status = ? AND paid_at <= 0", RechargePaid).Count(&result.PaidOrdersWithoutTimestamp).Error; err != nil {
			return err
		}
		if err := readFinanceRows(tx.Model(&LedgerEntry{}).Select("amount, amount_remainder_nano, account, amount_unit, type, description").Where("created_at >= ? AND created_at < ?", since, until), func(rows *sql.Rows) error {
			var entry LedgerEntry
			if err := rows.Scan(&entry.Amount, &entry.AmountRemainderNano, &entry.Account, &entry.AmountUnit, &entry.Type, &entry.Description); err != nil {
				return err
			}
			_, _, nano, _, err := LedgerMoney(entry)
			if err != nil {
				return err
			}
			operand.SetString(nano, 10)
			if operand.Sign() < 0 {
				debits.Sub(&debits, &operand)
			} else {
				credits.Add(&credits, &operand)
			}
			return nil
		}); err != nil {
			return err
		}

		if err := readFinanceRows(tx.Model(&User{}).Select("quota, quota_remainder_nano, used_quota, used_quota_remainder_nano"), func(rows *sql.Rows) error {
			var available, remainder, spent, spentRemainder int64
			if err := rows.Scan(&available, &remainder, &spent, &spentRemainder); err != nil {
				return err
			}
			apiAvailable.Add(&apiAvailable, common.QuotaMoney(available, remainder))
			apiSpent.Add(&apiSpent, common.QuotaMoney(spent, spentRemainder))
			return nil
		}); err != nil {
			return err
		}
		if err := readFinanceRows(tx.Model(&MoneyAccount{}).Select("reserved_nano"), func(rows *sql.Rows) error {
			var raw string
			if err := rows.Scan(&raw); err != nil {
				return err
			}
			amount, err := common.ParseNano(raw)
			if err != nil {
				return err
			}
			apiReserved.Add(&apiReserved, amount)
			result.CanonicalMoneyAccounts++
			return nil
		}); err != nil {
			return err
		}
		return readFinanceRows(relayLogScope(tx.Model(&Log{})).Select("quota, quota_remainder_nano, unfunded_quota, unfunded_quota_remainder_nano, status").Where("created_at >= ? AND created_at < ?", since, until), func(rows *sql.Rows) error {
			var quota, quotaRemainder, shortfall, shortfallRemainder int64
			var status int
			if err := rows.Scan(&quota, &quotaRemainder, &shortfall, &shortfallRemainder, &status); err != nil {
				return err
			}
			operand.Set(common.QuotaMoney(quota, quotaRemainder))
			collected.Add(&collected, &operand)
			operand.Set(common.QuotaMoney(shortfall, shortfallRemainder))
			unfunded.Add(&unfunded, &operand)
			result.APIRequestCount++
			switch status {
			case 1:
				result.APISuccessCount++
			case 2:
				result.APIFailedCount++
			case 3:
				result.APICancelledCount++
			}
			return nil
		})
	})
	if err != nil {
		return nil, err
	}
	result.APIAvailableNano = apiAvailable.String()
	result.APIRecordedReservedNano = apiReserved.String()
	result.APILifetimeSpentNano = apiSpent.String()
	result.WalletBalanceNano = wallet.String()
	result.PaidRechargeNano = paid.String()
	result.LedgerCreditsNano = credits.String()
	result.LedgerDebitsNano = debits.String()
	result.APICollectedNano = collected.String()
	result.APIUnfundedNano = unfunded.String()
	return result, nil
}
