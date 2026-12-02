package controller

import (
	"net/http"
	"sort"
	"strconv"
	"strings"

	"gorm.io/gorm"
	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

// AdminAccountActivity exposes a bounded account projection without credentials.
func AdminAccountActivity(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "administrator required")
		return
	}
	owner, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	if _, err := model.GetUserByID(owner); err != nil {
		common.ApiError(w, 404, "account not found")
		return
	}
	q := r.URL.Query()
	tab := q.Get("tab")
	if tab == "" {
		tab = "keys"
	}
	if (tab == "ledger" || tab == "sessions") && requestRole(r) != common.RoleRoot {
		common.ApiError(w, 403, "root role required for this account activity")
		return
	}
	page := 1
	if q.Has("page") {
		value, err := strconv.Atoi(q.Get("page"))
		if err != nil || value < 1 || value > 1000000 {
			common.ApiError(w, 400, "invalid activity page")
			return
		}
		page = value
	}
	const size = 20
	filter, filterErr := readAccountActivityFilter(q, tab)
	if filterErr != nil {
		common.ApiError(w, 400, filterErr.Error())
		return
	}
	items := []map[string]any{}
	var total int64
	read := func(table, target any, fields, order string) error {
		return model.DB.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
			query := func() *gorm.DB { return filter.apply(tx.Model(table).Where("user_id = ?", owner), tab) }
			if err := query().Count(&total).Error; err != nil {
				return err
			}
			return query().Select(strings.Split(fields, ", ")).Order(order).Offset((page - 1) * size).Limit(size).Find(target).Error
		})
	}
	var err error
	switch tab {
	case "keys":
		var rows []model.Token
		err = read(&model.Token{}, &rows, "id, user_id, name, status, group, expired_time, used_quota, used_quota_remainder_nano", "id DESC")
		for _, row := range rows {
			items = append(items, map[string]any{"id": row.ID, "user_id": row.UserID, "name": row.Name, "status": row.Status, "group": row.Group, "expired_time": row.ExpiredTime, "amount_nano": common.QuotaMoney(row.UsedQuota, row.UsedQuotaRemainderNano).String()})
		}
	case "logs":
		var rows []model.Log
		err = read(&model.Log{}, &rows, "id, user_id, model, requested_model, request_id, status, created_at, quota, quota_remainder_nano, token_name, error_code, prompt_tokens, completion_tokens, duration_ms, http_status, request_group, protocol", "created_at DESC, id DESC")
		for _, row := range rows {
			items = append(items, map[string]any{"id": row.ID, "user_id": row.UserID, "model": row.Model, "requested_model": row.RequestedModel, "request_id": row.RequestID, "status": row.Status, "created_at": row.CreatedAt, "amount_nano": common.QuotaMoney(row.Quota, row.QuotaRemainderNano).String(), "token_name": row.TokenName, "error_code": row.ErrorCode, "prompt_tokens": strconv.FormatInt(row.PromptTokens, 10), "completion_tokens": strconv.FormatInt(row.CompletionTokens, 10), "duration_ms": row.DurationMs, "http_status": row.HTTPStatus, "request_group": row.RequestGroup, "protocol": row.Protocol})
		}
	case "ledger":
		var rows []model.MoneyEntry
		err = read(&model.MoneyEntry{}, &rows, "id, user_id, sequence, kind, available_delta_nano, spent_delta_nano, available_after_nano, reason, created_at, operation_id", "sequence DESC")
		for _, row := range rows {
			items = append(items, map[string]any{"id": row.ID, "user_id": row.UserID, "sequence": row.Sequence, "type": row.Kind, "amount_nano": row.AvailableDeltaNano, "spent_nano": row.SpentDeltaNano, "balance_nano": row.AvailableAfterNano, "reason": row.Reason, "created_at": row.CreatedAt, "operation_id": row.OperationID})
		}
	case "orders":
		var rows []model.RechargeOrder
		err = read(&model.RechargeOrder{}, &rows, "id, user_id, order_number, amount, status, funding_source, created_at", "id DESC")
		for _, row := range rows {
			items = append(items, map[string]any{"id": row.ID, "user_id": row.UserID, "order_number": row.OrderNumber, "amount_nano": strconv.FormatInt(row.Amount, 10), "status": row.Status, "funding_source": model.PublicFundingSource(row.FundingSource), "created_at": row.CreatedAt})
		}
	case "sessions":
		rows := middleware.Sessions.ListByUser(owner, middleware.SessionToken(r))
		sort.Slice(rows, func(i, j int) bool {
			if rows[i].LastActive == rows[j].LastActive {
				return rows[i].ManagementID < rows[j].ManagementID
			}
			return rows[i].LastActive > rows[j].LastActive
		})
		total = int64(len(rows))
		start := min((page-1)*size, len(rows))
		for _, row := range rows[start:min(start+size, len(rows))] {
			items = append(items, map[string]any{"user_id": owner, "session_id": row.ManagementID, "device": row.DeviceName, "ip": row.IP, "created_at": row.CreatedAt, "last_active": row.LastActive, "expires_at": row.ExpiresAt, "is_current": row.IsCurrent})
		}
	default:
		common.ApiError(w, 400, "unsupported account activity")
		return
	}
	if err != nil {
		common.ApiError(w, 503, "account activity unavailable")
		return
	}
	common.ApiSuccess(w, map[string]any{"user_id": owner, "tab": tab, "page": page, "page_size": size, "total": total, "items": items, "concurrency_limit": middleware.GetMaxConcurrent(), "concurrency_scope": "platform_per_account", "concurrency_editable": false})
}

func TerminateAdminAccountSession(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if requestRole(r) != common.RoleRoot {
		common.ApiError(w, 403, "root role required")
		return
	}
	owner, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	id := r.PathValue("session")
	if len(id) != 64 || strings.Trim(id, "0123456789abcdef") != "" {
		common.ApiError(w, 400, "invalid session identifier")
		return
	}
	if !middleware.Sessions.RemoveByManagementID(owner, id) {
		common.ApiError(w, 404, "active session not found for this account")
		return
	}
	common.ApiSuccess(w, map[string]any{"user_id": owner, "session_id": id})
}
