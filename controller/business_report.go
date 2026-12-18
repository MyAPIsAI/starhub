package controller

import (
	"context"
	"net/http"
	"starhub/common"
	"starhub/model"
	"strconv"
	"time"
)

func BusinessReport(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "administrator required")
		return
	}
	q := r.URL.Query()
	now := time.Now().UTC().Unix() + 1
	if !q.Has("from") {
		q.Set("from", strconv.FormatInt(now-7*86400, 10))
	}
	if !q.Has("until") {
		q.Set("until", strconv.FormatInt(now, 10))
	}
	filters, err := readLogFilters(q, 0)
	if err != nil || filters.Until <= filters.From || filters.Until-filters.From > 31*86400 {
		common.ApiError(w, 400, "select a valid UTC window of at most 31 days")
		return
	}
	result, err := model.ReadBusinessReport(r.Context(), filters.From, filters.Until)
	if err != nil {
		common.ApiError(w, 500, "business report unavailable")
		return
	}
	common.ApiSuccess(w, result)
}

func BusinessThroughput(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, http.StatusForbidden, "administrator required")
		return
	}
	filters, err := readLogFilters(r.URL.Query(), 0)
	if err != nil || filters.From < 0 || filters.Until <= filters.From || filters.Until-filters.From > 31*86400 {
		common.ApiError(w, http.StatusBadRequest, "select a valid UTC window of at most 31 days")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	result, err := model.ReadBusinessThroughput(ctx, filters.From, filters.Until, time.Now())
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, "throughput unavailable")
		return
	}
	common.ApiSuccess(w, result)
}
