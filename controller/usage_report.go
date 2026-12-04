package controller

import (
	"encoding/csv"
	"errors"
	"net/http"
	"net/url"
	"starhub/common"
	"starhub/model"
	"strconv"
	"strings"
	"time"
)

func readLogFilters(q url.Values, userID int64) (model.LogFilters, error) {
	f := model.LogFilters{UserID: userID, Model: q.Get("model"), Query: strings.TrimSpace(q.Get("query")), Group: q.Get("group"), Vendor: q.Get("vendor"), CallType: q.Get("call_type"), RequestMode: q.Get("request_mode")}
	f.Admission, f.FailureStage = q.Get("admission"), q.Get("failure_stage")
	if f.Admission != "" && f.Admission != "rejected" && f.Admission != "sent" {
		return f, errors.New("invalid admission filter")
	}
	if len(f.FailureStage) > 32 {
		return f, errors.New("failure stage filter is too long")
	}
	if raw := q.Get("http_status"); raw != "" {
		status, err := strconv.Atoi(raw)
		if err != nil || status < 100 || status > 599 {
			return f, errors.New("invalid HTTP status filter")
		}
		f.HTTPStatus = status
	}
	if q.Has("actual_model") {
		value := q.Get("actual_model")
		if len(value) > 256 {
			return f, errors.New("model filter too long")
		}
		f.ActualModel = &value
	}
	if q.Has("exact_group") {
		value := q.Get("exact_group")
		if len(value) > 64 {
			return f, errors.New("group filter too long")
		}
		f.ExactGroup = &value
	}
	for _, item := range []struct {
		value string
		limit int
	}{{f.Model, 256}, {f.Query, 256}, {f.Group, 64}, {f.Vendor, 128}, {f.CallType, 32}, {f.RequestMode, 16}} {
		if len(item.value) > item.limit {
			return f, errors.New("filter is too long")
		}
	}
	switch q.Get("status") {
	case "", "all":
	case "success":
		f.Status = 1
	case "failed":
		f.Status = 2
	case "cancelled":
		f.Status = 3
	default:
		return f, errors.New("invalid request status filter")
	}
	for key, target := range map[string]*int64{"from": &f.From, "until": &f.Until, "token_id": &f.TokenID} {
		if raw := q.Get(key); raw != "" {
			value, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || value < 0 {
				return f, errors.New("invalid numeric filter")
			}
			*target = value
		}
	}
	if f.Until > 0 && f.From >= f.Until {
		return f, errors.New("invalid time range")
	}
	return f, nil
}

// UserUsageReport always uses the authenticated account, including administrators.
func UserUsageReport(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	now := time.Now().UTC().Unix() + 1
	if !q.Has("until") {
		q.Set("until", strconv.FormatInt(now, 10))
	}
	if !q.Has("from") {
		q.Set("from", strconv.FormatInt(now-7*86400, 10))
	}
	filters, err := readLogFilters(q, requestUserID(r))
	dimension := q.Get("dimension")
	if dimension == "" {
		dimension = "day"
	}
	if err != nil || !model.ValidUsageDimension(dimension) || filters.From < 0 || filters.Until <= filters.From || filters.Until-filters.From > 31*86400 {
		common.ApiError(w, 400, "select a valid UTC window of at most 31 days and a supported dimension")
		return
	}
	if q.Get("format") == "requests_csv" {
		rows, err := model.ListFilteredLogsForExport(r.Context(), filters)
		if err != nil {
			if errors.Is(err, model.ErrExportTooLarge) {
				common.ApiError(w, 400, err.Error())
			} else {
				common.ApiError(w, 500, "request export unavailable")
			}
			return
		}
		content, _, err := formatLogExport("requests", rows)
		if err != nil {
			common.ApiError(w, 500, "request export unavailable")
			return
		}
		content, err = formatExportCSV(content, "en")
		if err != nil {
			common.ApiError(w, 500, "request export formatting failed")
			return
		}
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="matching-requests.csv"`)
		_, _ = w.Write(content)
		return
	}
	report, err := model.ReadUsageReport(r.Context(), filters, dimension)
	if err != nil {
		common.ApiError(w, 500, "usage report unavailable")
		return
	}
	if q.Get("format") == "csv" {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="usage-report.csv"`)
		writer := csv.NewWriter(w)
		_ = writer.Write([]string{"Dimension", "Value", "Requests", "Success", "Failed", "Cancelled", "Input tokens", "Output tokens", "Amount (nano-USD)", "Unfunded (nano-USD)", "From (UTC)", "Until exclusive (UTC)", "Time basis"})
		for _, row := range report.Rows {
			value := safeExportText(row.Value)
			_ = writer.Write([]string{dimension, value, strconv.FormatInt(row.Requests, 10), strconv.FormatInt(row.Success, 10), strconv.FormatInt(row.Failed, 10), strconv.FormatInt(row.Cancelled, 10), row.InputTokens, row.OutputTokens, row.AmountNano, row.UnfundedNano, time.Unix(filters.From, 0).UTC().Format(time.RFC3339), time.Unix(filters.Until, 0).UTC().Format(time.RFC3339), report.TimeBasis})
		}
		writer.Flush()
		return
	}
	common.ApiSuccess(w, report)
}
