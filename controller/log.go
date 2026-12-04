package controller

import (
	"encoding/json"
	"net/http"
	"strconv"

	"starhub/common"
	"starhub/model"
	"starhub/relay"
)

func ListLogs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page, _ := strconv.ParseInt(q.Get("p"), 10, 64)
	pageSize, _ := strconv.ParseInt(q.Get("page_size"), 10, 64)
	if page < 1 {
		page = 1
	}
	if page > 1000000000 {
		common.ApiError(w, http.StatusBadRequest, "page is too large")
		return
	}
	if pageSize < 1 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	userID := int64(0)
	if !common.IsAdminRole(requestRole(r)) || q.Get("scope") == "mine" {
		userID = requestUserID(r)
	}
	filters, err := readLogFilters(q, userID)
	if err != nil {
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	logs, total, summary, err := model.ListFilteredLogs(r.Context(), filters, page, pageSize)
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	type logProjection model.Log
	type logView struct {
		logProjection
		DurationMS         int64                `json:"duration_ms"`
		RecordedDurationMS int64                `json:"recorded_duration_ms"`
		QuotaNano          string               `json:"quota_nano"`
		UnfundedQuotaNano  string               `json:"unfunded_quota_nano"`
		BillingDetails     relay.BillingDisplay `json:"billing_details"`
		RoutingTrace       json.RawMessage      `json:"routing_trace,omitempty"`
		ActualModel        string               `json:"actual_model"`
	}
	items := make([]logView, 0, len(logs))
	for _, entry := range logs {
		view := logView{logProjection: logProjection(entry), QuotaNano: common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano).String(), UnfundedQuotaNano: common.QuotaMoney(entry.UnfundedQuota, entry.UnfundedQuotaRemainderNano).String(), BillingDetails: relay.DescribeBilling(&entry)}
		view.DurationMS, view.RecordedDurationMS = entry.ResponseDuration(), entry.DurationMs
		if entry.ChannelID > 0 {
			view.ActualModel = entry.Model
		}
		if common.IsAdminRole(requestRole(r)) && json.Valid([]byte(entry.RoutingEvidence)) {
			view.RoutingTrace = json.RawMessage(entry.RoutingEvidence)
		}
		if !common.IsAdminRole(requestRole(r)) {
			view.logProjection.ChannelID = 0
			view.logProjection.UsedChannels = ""
			view.logProjection.UpstreamRequestID = ""
		}
		items = append(items, view)
	}
	common.ApiSuccess(w, map[string]any{
		"filtering_supported": true,
		"items":               items,
		"total":               total,
		"page":                page,
		"page_size":           pageSize,
		"summary":             summary,
	})
}
