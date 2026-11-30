package controller

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strconv"
	"strings"
	"time"

	"starhub/common"
	"starhub/model"
	"starhub/relay"
)

type createExportRequest struct {
	Type      string `json:"type"`
	RangeDays int    `json:"range_days"`
	Language  string `json:"language"`
}

func ListExports(w http.ResponseWriter, r *http.Request) {
	userID := int64(0)
	if !common.IsAdminRole(requestRole(r)) {
		userID = requestUserID(r)
	}
	_ = model.CleanExpiredExports()
	exports, err := model.ListExports(userID)
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	data := make([]map[string]any, 0, len(exports))
	for i := range exports {
		data = append(data, exportJSON(&exports[i]))
	}
	common.ApiSuccess(w, data)
}

func CreateExport(w http.ResponseWriter, r *http.Request) {
	var req createExportRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	typ := strings.TrimSpace(req.Type)
	if typ != "requests" && typ != "ledger" && typ != "usage" && typ != "money_ledger" {
		common.ApiError(w, http.StatusBadRequest, "type must be requests, ledger, usage or money_ledger")
		return
	}
	if req.RangeDays < 1 || req.RangeDays > 31 {
		common.ApiError(w, http.StatusBadRequest, "range_days must be between 1 and 31")
		return
	}
	userID := requestUserID(r)
	language := req.Language
	if language == "" {
		language = "en"
		if user, err := model.GetUserByID(userID); err == nil && user.Language != "" {
			language = user.Language
		}
	}
	if language != "en" && language != "zh" && language != "ar" && language != "ko" {
		common.ApiError(w, 400, "unsupported export language")
		return
	}
	now := time.Now().UTC()
	from := now.AddDate(0, 0, -req.RangeDays)
	until := now.Unix() + 1
	var content []byte
	var rowCount int
	var err error
	if typ == "money_ledger" {
		content, rowCount, err = buildMoneyLedgerExport(userID, from, until)
	} else if typ == "ledger" {
		content, rowCount, err = buildLedgerExport(userID, from, until)
	} else {
		content, rowCount, err = buildLogExport(typ, userID, from, until)
	}
	if err != nil {
		if errors.Is(err, model.ErrExportTooLarge) {
			common.ApiError(w, 400, err.Error())
			return
		}
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	content, err = formatExportCSV(content, language)
	if err != nil {
		common.ApiError(w, 500, "export formatting failed")
		return
	}
	sizeKB := (len(content) + 1023) / 1024
	rec := &model.ExportRecord{
		SchemaVersion: 2, From: from.Unix(), Until: until, Timezone: "UTC", TimeBasis: "created_at", Language: language, CreatedAt: now.Unix(),
		UserID:    userID,
		Type:      typ,
		RangeDays: req.RangeDays,
		RowCount:  rowCount,
		SizeKB:    sizeKB,
		Status:    "completed",
		Content:   content,
	}
	if err := model.InsertExport(rec); err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	common.ApiSuccess(w, exportJSON(rec))
}

func DownloadExport(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	rec, err := model.GetExport(id)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, "export not found")
		return
	}
	if !canManageExport(r, rec) {
		common.ApiError(w, http.StatusForbidden, "cannot download an export owned by another user")
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", rec.Filename))
	w.Header().Set("Content-Length", strconv.Itoa(len(rec.Content)))
	_, _ = w.Write(rec.Content)
}

func canManageExport(r *http.Request, e *model.ExportRecord) bool {
	return common.IsAdminRole(requestRole(r)) || e.UserID == requestUserID(r)
}

func exportJSON(e *model.ExportRecord) map[string]any {
	return map[string]any{
		"schema_version": e.SchemaVersion, "from": e.From, "until": e.Until, "timezone": e.Timezone, "time_basis": e.TimeBasis, "language": e.Language,
		"id":         e.ID,
		"user_id":    e.UserID,
		"type":       e.Type,
		"range_days": e.RangeDays,
		"row_count":  e.RowCount,
		"size_kb":    e.SizeKB,
		"status":     e.Status,
		"filename":   e.Filename,
		"created_at": e.CreatedAt,
	}
}

func buildLogExport(typ string, userID int64, from time.Time, until ...int64) ([]byte, int, error) {
	logs, err := model.ListLogsSince(userID, from.Unix(), until...)
	if err != nil {
		return nil, 0, err
	}
	return formatLogExport(typ, logs)
}

func formatLogExport(typ string, logs []model.Log) ([]byte, int, error) {
	var buf strings.Builder
	writer := csv.NewWriter(&buf)
	if typ == "usage" {
		writer.Write([]string{"Date", "Requests", "Prompt Tokens", "Completion Tokens", "Quota", "Amount (nano-USD)", "Unfunded (nano-USD)", "Amount (USD)"})
		dayMap := map[string]*struct {
			date            string
			requests        int64
			promptTokens    int64
			completionToken int64
			quota           big.Int
			unfunded        big.Int
		}{}
		var order []string
		for _, l := range logs {
			day := time.Unix(l.CreatedAt, 0).UTC().Format("2006-01-02")
			entry, exists := dayMap[day]
			if !exists {
				entry = &struct {
					date            string
					requests        int64
					promptTokens    int64
					completionToken int64
					quota           big.Int
					unfunded        big.Int
				}{date: day}
				dayMap[day] = entry
				order = append(order, day)
			}
			entry.requests++
			entry.promptTokens += l.PromptTokens
			entry.completionToken += l.CompletionTokens
			entry.quota.Add(&entry.quota, common.QuotaMoney(l.Quota, l.QuotaRemainderNano))
			entry.unfunded.Add(&entry.unfunded, common.QuotaMoney(l.UnfundedQuota, l.UnfundedQuotaRemainderNano))
		}
		for _, day := range order {
			e := dayMap[day]
			writer.Write([]string{
				e.date,
				strconv.FormatInt(e.requests, 10),
				strconv.FormatInt(e.promptTokens, 10),
				strconv.FormatInt(e.completionToken, 10),
				new(big.Int).Quo(&e.quota, big.NewInt(common.NanoPerLegacyQuota)).String(), e.quota.String(), e.unfunded.String(), exportUSD(&e.quota),
			})
		}
		writer.Flush()
		return []byte(buf.String()), len(order), nil
	}
	writer.Write([]string{"ID", "Time (UTC)", "User ID", "Token ID", "Token Name", "Model", "Prompt Tokens", "Completion Tokens", "Quota", "Requested Model", "Amount (nano-USD)", "Unfunded (nano-USD)", "Amount (USD)", "Status", "Request ID", "Trace ID", "HTTP Status", "Price Version", "Service Group", "Billing Mode", "Effective Multiplier", "Billing Details", "Recorded Vendor", "Call Type", "Request Mode"})
	for _, l := range logs {
		details := relay.DescribeBilling(&l)
		group := l.RequestGroup
		if group == "" {
			group = details.Group
		}
		raw, _ := json.Marshal(details)
		writer.Write([]string{
			strconv.FormatInt(l.ID, 10),
			time.Unix(l.CreatedAt, 0).UTC().Format(time.RFC3339),
			strconv.FormatInt(l.UserID, 10),
			strconv.FormatInt(l.TokenID, 10),
			l.TokenName,
			l.Model,
			strconv.FormatInt(l.PromptTokens, 10),
			strconv.FormatInt(l.CompletionTokens, 10),
			strconv.FormatInt(l.Quota, 10),
			l.RequestedModel, common.QuotaMoney(l.Quota, l.QuotaRemainderNano).String(), common.QuotaMoney(l.UnfundedQuota, l.UnfundedQuotaRemainderNano).String(),
			exportUSD(common.QuotaMoney(l.Quota, l.QuotaRemainderNano)), map[int]string{1: "success", 2: "failed", 3: "cancelled"}[l.Status], l.RequestID, fmt.Sprintf("log_%d", l.ID), strconv.Itoa(l.HTTPStatus), strconv.FormatInt(l.PriceVersion, 10),
			group, details.Mode, details.Multipliers["effective"], string(raw), l.ActualVendor, l.CallType, l.RequestMode,
		})
	}
	writer.Flush()
	return []byte(buf.String()), len(logs), nil
}

func buildLedgerExport(userID int64, from time.Time, until ...int64) ([]byte, int, error) {
	entries, err := model.ListLedgerSince(userID, from.Unix(), until...)
	if err != nil {
		return nil, 0, err
	}
	var buf strings.Builder
	writer := csv.NewWriter(&buf)
	writer.Write([]string{"Ledger ID", "Time (UTC)", "Type", "Amount (nano-USD)", "Balance After (nano-USD)", "Description", "Order ID", "Trace ID", "Funding Source", "API Quota Eligible"})
	for _, e := range entries {
		_, _, amountNano, balanceNano, err := model.LedgerMoney(e)
		if err != nil {
			return nil, 0, err
		}
		writer.Write([]string{
			strconv.FormatInt(e.ID, 10),
			time.Unix(e.CreatedAt, 0).UTC().Format(time.RFC3339),
			e.Type,
			amountNano,
			balanceNano,
			e.Description,
			e.OrderID,
			e.TraceID,
			model.PublicFundingSource(e.FundingSource),
			"false",
		})
	}
	writer.Flush()
	return []byte(buf.String()), len(entries), nil
}

func buildMoneyLedgerExport(userID int64, from time.Time, until ...int64) ([]byte, int, error) {
	entries := []model.MoneyEntry{}
	query := model.DB.Where("user_id = ? AND created_at >= ?", userID, from.Unix())
	if len(until) > 0 {
		query = query.Where("created_at < ?", until[0])
	}
	if err := query.Order("sequence DESC").Limit(model.MaxExportRows + 1).Find(&entries).Error; err != nil {
		return nil, 0, err
	}
	if len(entries) > model.MaxExportRows {
		return nil, 0, model.ErrExportTooLarge
	}
	var out strings.Builder
	writer := csv.NewWriter(&out)
	writer.Write([]string{"Ledger ID", "Time (UTC)", "Sequence", "Type", "Available Delta (nano-USD)", "Reserved Delta (nano-USD)", "Spent Delta (nano-USD)", "Available After (nano-USD)", "Reserved After (nano-USD)", "Spent After (nano-USD)", "Operation ID", "Reservation ID", "Usage Log ID", "Funding Source", "Actor ID", "Reason"})
	for _, row := range entries {
		writer.Write([]string{strconv.FormatInt(row.ID, 10), time.Unix(row.CreatedAt, 0).UTC().Format(time.RFC3339), strconv.FormatInt(row.Sequence, 10), row.Kind, row.AvailableDeltaNano, row.ReservedDeltaNano, row.SpentDeltaNano, row.AvailableAfterNano, row.ReservedAfterNano, row.SpentAfterNano, row.OperationID, row.ReservationID, strconv.FormatInt(row.LogID, 10), row.FundingSource, strconv.FormatInt(row.ActorID, 10), row.Reason})
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		return nil, 0, err
	}
	return []byte(out.String()), len(entries), nil
}
