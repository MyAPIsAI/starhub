package controller

import (
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"starhub/common"
	"starhub/model"
	"starhub/setting"
)

// PlazaQuality returns a bounded UTC day, scoped to the same catalog identity
// and group as browsing. It never exposes log identifiers or billing fields.
func PlazaQuality(w http.ResponseWriter, r *http.Request) {
	group, userGroup, userID, ok := plazaBrowseScope(w, r)
	if !ok {
		return
	}
	access, err := model.ServiceGroupAccess(r.Context(), []string{group}, userID)
	if err != nil {
		common.ApiError(w, 503, "service quality unavailable")
		return
	}
	if !setting.ContainsGroupRatio(group) || !access[group] {
		common.ApiError(w, 403, "browsing group unavailable")
		return
	}
	name := r.URL.Query().Get("model")
	if strings.TrimSpace(name) == "" || len(name) > 128 || !utf8.ValidString(name) {
		common.ApiError(w, 400, "invalid model")
		return
	}
	now := time.Now().UTC()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	date := r.URL.Query().Get("date")
	if date == "" {
		date = today.Format("2006-01-02")
	}
	day, err := time.Parse("2006-01-02", date)
	if err != nil || day.Format("2006-01-02") != date || day.After(today) || day.Before(today.AddDate(0, 0, -89)) {
		common.ApiError(w, 400, "date must be within the last 90 UTC days")
		return
	}
	rows, err := buildPlazaRows(r.Context(), group, userGroup, userID)
	if err != nil {
		common.ApiError(w, 503, "service quality unavailable")
		return
	}
	visible := false
	for _, row := range rows {
		visible = visible || row.ID == name
	}
	if !visible {
		common.ApiError(w, 404, "model not found")
		return
	}
	view, err := model.ReadPlazaQualityDay(r.Context(), name, group, day, now)
	if err != nil {
		common.ApiError(w, 503, "service quality unavailable")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	common.ApiSuccess(w, view)
}
