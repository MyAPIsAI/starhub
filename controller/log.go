package controller

import (
	"encoding/json"
	"errors"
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
	filters.AdminDetails = common.IsAdminRole(requestRole(r))
	if q.Get("format") == "requests_csv" {
		rows, err := model.ListFilteredLogsForExport(r.Context(), filters)
		if err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, model.ErrExportTooLarge) {
				status = http.StatusBadRequest
			}
			common.ApiError(w, status, "filtered request export unavailable")
			return
		}
		content, _, err := formatLogExport("requests", rows)
		if err == nil {
			content, err = formatExportCSV(content, "en")
		}
		if err != nil {
			common.ApiError(w, 500, "request export formatting failed")
			return
		}
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="matching-requests.csv"`)
		_, _ = w.Write(content)
		return
	}
	logs, total, summary, err := model.ListFilteredLogs(r.Context(), filters, page, pageSize)
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	userNames, channelNames := map[int64]string{}, map[int64]string{}
	if filters.AdminDetails {
		owners, channels := []int64{}, []int64{}
		for _, entry := range logs {
			if entry.UserID > 0 {
				owners = append(owners, entry.UserID)
			}
			if entry.ChannelID > 0 {
				channels = append(channels, entry.ChannelID)
			}
		}
		if len(owners) > 0 {
			var rows []struct {
				ID       int64
				Username string
			}
			if err := model.DB.WithContext(r.Context()).Model(&model.User{}).Select("id, username").Where("id IN ?", owners).Find(&rows).Error; err != nil {
				common.ApiError(w, 500, "request account names unavailable")
				return
			}
			for _, row := range rows {
				userNames[row.ID] = row.Username
			}
		}
		if len(channels) > 0 {
			var rows []struct {
				ID   int64
				Name string
			}
			if err := model.DB.WithContext(r.Context()).Model(&model.Channel{}).Select("id, name").Where("id IN ?", channels).Find(&rows).Error; err != nil {
				common.ApiError(w, 500, "request channel names unavailable")
				return
			}
			for _, row := range rows {
				channelNames[row.ID] = row.Name
			}
		}
	}
	type logProjection model.Log
	type logView struct {
		logProjection
		LogReference       string               `json:"log_reference"`
		OwnerReference     string               `json:"owner_reference,omitempty"`
		TokenReference     string               `json:"token_reference,omitempty"`
		ChannelReference   string               `json:"channel_reference,omitempty"`
		UserName           string               `json:"user_name,omitempty"`
		ChannelName        string               `json:"channel_name,omitempty"`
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
		view.LogReference = "log_" + strconv.FormatInt(entry.ID, 10)
		if entry.UserID > 0 {
			view.OwnerReference = strconv.FormatInt(entry.UserID, 10)
		}
		if entry.TokenID > 0 {
			view.TokenReference = strconv.FormatInt(entry.TokenID, 10)
		}
		if filters.AdminDetails {
			view.UserName, view.ChannelName = userNames[entry.UserID], channelNames[entry.ChannelID]
			if entry.ChannelID > 0 {
				view.ChannelReference = strconv.FormatInt(entry.ChannelID, 10)
			}
		}
		view.DurationMS, view.RecordedDurationMS = entry.ResponseDuration(), entry.DurationMs
		if entry.ChannelID > 0 {
			view.ActualModel = entry.Model
		}
		if common.IsAdminRole(requestRole(r)) && json.Valid([]byte(entry.RoutingEvidence)) {
			view.RoutingTrace = json.RawMessage(entry.RoutingEvidence)
		}
		if !common.IsAdminRole(requestRole(r)) {
			view.logProjection.ChannelID = 0
			view.logProjection.LocalResourceInstanceID = 0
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
