package controller

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"starhub/common"
	"starhub/model"
)

// ListAuditLogs serves GET /api/audit (admin only).
func ListAuditLogs(w http.ResponseWriter, r *http.Request) {
	if !auditAdmin(w, r) {
		return
	}
	q := r.URL.Query()
	page, _ := strconv.ParseInt(q.Get("p"), 10, 64)
	if page < 1 {
		page = 1
	}
	pageSize, _ := strconv.ParseInt(q.Get("page_size"), 10, 64)
	if pageSize < 1 {
		pageSize = 20
	}
	if page > 1_000_000_000 || len(q.Get("q")) > 512 || len(q.Get("actor")) > 256 || len(q.Get("method")) > 32 {
		common.ApiError(w, 400, "invalid audit filter")
		return
	}
	days := q.Get("days")
	var since int64
	if days != "" && days != "all" {
		if days != "1" && days != "7" && days != "30" {
			common.ApiError(w, 400, "invalid audit time range")
			return
		}
		count, _ := strconv.Atoi(days)
		since = time.Now().Add(-time.Duration(count) * 24 * time.Hour).Unix()
	}
	logs, total, err := model.ListAuditLogsFiltered(r.Context(), page, pageSize, model.AuditFilter{Search: strings.TrimSpace(q.Get("q")), Method: q.Get("method"), Actor: q.Get("actor"), Since: since})
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, "audit logs unavailable")
		return
	}
	common.ApiSuccess(w, map[string]any{
		"items": logs,
		"total": total,
	})
}

func auditAdmin(w http.ResponseWriter, r *http.Request) bool {
	w.Header().Set("Cache-Control", "private, no-store")
	if requestRole(r) != common.RoleAdmin && requestRole(r) != common.RoleRoot {
		common.ApiError(w, 403, "admin role required")
		return false
	}
	return true
}

func AuditFilterOptions(w http.ResponseWriter, r *http.Request) {
	if !auditAdmin(w, r) {
		return
	}
	options, err := model.ListAuditFilterOptions(r.Context())
	if err != nil {
		common.ApiError(w, 500, "audit filter options unavailable")
		return
	}
	common.ApiSuccess(w, options)
}
