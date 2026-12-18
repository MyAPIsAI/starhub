package model

import (
	"context"
	"errors"
	"math/big"
	"sort"
	"starhub/common"
	"strconv"
	"time"
)

type UsageReportRow struct {
	Value                           string `json:"value"`
	Requests                        int64  `json:"requests"`
	Success                         int64  `json:"success"`
	Failed                          int64  `json:"failed"`
	Cancelled                       int64  `json:"cancelled"`
	InputTokens                     string `json:"input_tokens"`
	OutputTokens                    string `json:"output_tokens"`
	AmountNano                      string `json:"amount_nano"`
	UnfundedNano                    string `json:"unfunded_nano"`
	input, output, amount, unfunded big.Int
}
type UsageReport struct {
	From      int64            `json:"from"`
	Until     int64            `json:"until"`
	Timezone  string           `json:"timezone"`
	TimeBasis string           `json:"time_basis"`
	Dimension string           `json:"dimension"`
	Rows      []UsageReportRow `json:"rows"`
	Total     UsageReportRow   `json:"total"`
}

func ValidUsageDimension(value string) bool {
	switch value {
	case "hour", "day", "day_token", "model", "token", "group", "vendor", "call_type", "request_mode":
		return true
	}
	return false
}

// ReadUsageReport scans all matching records on the server and retains only
// aggregates. No current catalog data is used to fill historical dimensions.
func ReadUsageReport(ctx context.Context, filter LogFilters, dimension string) (*UsageReport, error) {
	if !ValidUsageDimension(dimension) || filter.From < 0 || filter.Until <= filter.From || filter.Until-filter.From > 31*86400 {
		return nil, errors.New("invalid report window or dimension")
	}
	report := &UsageReport{From: filter.From, Until: filter.Until, Timezone: "UTC", TimeBasis: "created_at", Dimension: dimension, Rows: []UsageReportRow{}}
	rows, err := filteredLogQuery(DB.WithContext(ctx), filter).Select("created_at, model, token_id, request_group, actual_vendor, call_type, request_mode, status, prompt_tokens, completion_tokens, quota, quota_remainder_nano, unfunded_quota, unfunded_quota_remainder_nano").Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	groups := map[string]*UsageReportRow{}
	add := func(target *UsageReportRow, entry *Log) {
		target.Requests++
		switch entry.Status {
		case 1:
			target.Success++
		case 2:
			target.Failed++
		case 3:
			target.Cancelled++
		}
		target.input.Add(&target.input, big.NewInt(entry.PromptTokens))
		target.output.Add(&target.output, big.NewInt(entry.CompletionTokens))
		target.amount.Add(&target.amount, common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano))
		target.unfunded.Add(&target.unfunded, common.QuotaMoney(entry.UnfundedQuota, entry.UnfundedQuotaRemainderNano))
	}
	for rows.Next() {
		var entry Log
		if err := DB.ScanRows(rows, &entry); err != nil {
			return nil, err
		}
		value := ""
		switch dimension {
		case "hour":
			value = time.Unix(entry.CreatedAt, 0).UTC().Format("2006-01-02T15:00:00Z")
		case "day":
			value = time.Unix(entry.CreatedAt, 0).UTC().Format("2006-01-02")
		case "day_token":
			value = time.Unix(entry.CreatedAt, 0).UTC().Format("2006-01-02") + "/" + strconv.FormatInt(max(0, entry.TokenID), 10)
		case "model":
			value = entry.Model
		case "token":
			if entry.TokenID > 0 {
				value = strconv.FormatInt(entry.TokenID, 10)
			}
		case "group":
			value = entry.RequestGroup
		case "vendor":
			value = entry.ActualVendor
		case "call_type":
			value = entry.CallType
		case "request_mode":
			value = entry.RequestMode
		}
		if groups[value] == nil {
			if len(groups) >= 10000 {
				return nil, errors.New("too many report groups; narrow the filters")
			}
			groups[value] = &UsageReportRow{Value: value}
		}
		add(groups[value], &entry)
		add(&report.Total, &entry)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	finish := func(row *UsageReportRow) {
		row.InputTokens = row.input.String()
		row.OutputTokens = row.output.String()
		row.AmountNano = row.amount.String()
		row.UnfundedNano = row.unfunded.String()
	}
	finish(&report.Total)
	for _, row := range groups {
		finish(row)
		report.Rows = append(report.Rows, *row)
	}
	sort.Slice(report.Rows, func(i, j int) bool { return report.Rows[i].Value < report.Rows[j].Value })
	return report, nil
}
