package controller

import (
	"errors"
	"net/http"
	"starhub/common"
	"starhub/model"
	"strconv"
	"time"
)

func UserQualityReport(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	now := time.Now().UTC().Unix() + 1
	if !q.Has("from") {
		q.Set("from", strconv.FormatInt(now-7*86400, 10))
	}
	if !q.Has("until") {
		q.Set("until", strconv.FormatInt(now, 10))
	}
	filters, err := readLogFilters(q, requestUserID(r))
	if err != nil || filters.UserID <= 0 || filters.From < 0 || filters.Until <= filters.From || filters.Until-filters.From > 31*86400 {
		common.ApiError(w, 400, "select a valid UTC window of at most 31 days")
		return
	}
	report, err := model.ReadQualityReport(r.Context(), filters)
	if err != nil {
		if errors.Is(err, model.ErrExportTooLarge) {
			common.ApiError(w, 400, "quality window exceeds 100000 records; narrow the range")
		} else {
			common.ApiError(w, 500, "quality report unavailable")
		}
		return
	}
	common.ApiSuccess(w, report)
}
