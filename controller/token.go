package controller

import (
	"errors"
	"net/http"
	"strings"

	"starhub/common"
	"starhub/model"
	"starhub/setting"
)

type tokenPayload struct {
	RemainQuotaNano      *string `json:"remain_quota_nano"`
	PeriodQuotaLimitNano *string `json:"period_quota_limit_nano"`
	QuotaPeriod          string  `json:"quota_period"`
	PeriodQuotaLimit     *int64  `json:"period_quota_limit"`
	QuotaRegion          string  `json:"quota_region"`
	SmartAccess          *bool   `json:"smart_access"`
	SmartCandidates      string  `json:"smart_candidates"`
	Name                 string  `json:"name"`
	RemainQuota          *int64  `json:"remain_quota"`
	UnlimitedQuota       *bool   `json:"unlimited_quota"`
	ExpiredTime          *int64  `json:"expired_time"`
	Group                string  `json:"group"`
	ModelLimits          string  `json:"model_limits"`
	AllowIps             string  `json:"allow_ips"`
	AutoGroups           string  `json:"auto_groups"`
}

func CreateToken(w http.ResponseWriter, r *http.Request) {
	var req tokenPayload
	if !decodeJSONBody(w, r, &req) {
		return
	}
	unlimited := req.UnlimitedQuota != nil && *req.UnlimitedQuota
	if req.QuotaPeriod != "" && req.QuotaPeriod != "never" && req.QuotaPeriod != "daily" && req.QuotaPeriod != "monthly" {
		common.ApiError(w, 400, "invalid quota period")
		return
	}
	periodic := req.QuotaPeriod == "daily" || req.QuotaPeriod == "monthly"
	if periodic && ((req.PeriodQuotaLimit == nil && req.PeriodQuotaLimitNano == nil) || req.RemainQuota != nil || req.RemainQuotaNano != nil || unlimited) {
		common.ApiError(w, 400, "period quota limit required without a lifetime balance")
		return
	}
	remainQuota := int64(0)
	if !unlimited {
		if req.RemainQuota != nil {
			if *req.RemainQuota < 0 {
				common.ApiError(w, http.StatusBadRequest, "remain_quota must be >= 0")
				return
			}
			remainQuota = *req.RemainQuota
		} else {
			remainQuota = common.DefaultTokenQuota
		}
	}
	expiredTime := int64(-1)
	if req.ExpiredTime != nil && *req.ExpiredTime > 0 {
		expiredTime = *req.ExpiredTime
	}
	group := strings.TrimSpace(req.Group)
	if group != "" && group != common.AutoGroup && !setting.ContainsGroupRatio(group) {
		common.ApiError(w, http.StatusBadRequest, "group has no ratio configured")
		return
	}
	autoGroups := strings.TrimSpace(req.AutoGroups)
	if group == common.AutoGroup {
		if len(model.SplitList(autoGroups)) == 0 {
			common.ApiError(w, http.StatusBadRequest, "auto group requires auto_groups to be set")
			return
		}
		for _, g := range model.SplitList(autoGroups) {
			if !setting.ContainsGroupRatio(g) {
				common.ApiError(w, http.StatusBadRequest, "auto_groups entry "+g+" has no ratio configured")
				return
			}
		}
	}
	if !validateTokenGroupAccess(w, r, requestUserID(r), group, autoGroups) {
		return
	}
	allowIps := strings.TrimSpace(req.AllowIps)
	if err := model.ValidateAllowIpsCount(allowIps); err != nil {
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	token := &model.Token{
		QuotaPeriod:     req.QuotaPeriod,
		QuotaRegion:     strings.TrimSpace(req.QuotaRegion),
		SmartAccess:     req.SmartAccess,
		SmartCandidates: strings.TrimSpace(req.SmartCandidates),
		UserID:          requestUserID(r),
		Name:            strings.TrimSpace(req.Name),
		Status:          common.StatusEnabled,
		Group:           group,
		ExpiredTime:     expiredTime,
		RemainQuota:     remainQuota,
		UnlimitedQuota:  unlimited,
		ModelLimits:     strings.TrimSpace(req.ModelLimits),
		AllowIps:        allowIps,
		AutoGroups:      autoGroups,
	}
	if req.PeriodQuotaLimit != nil {
		token.PeriodQuotaLimit = *req.PeriodQuotaLimit
	}

	money := map[string]any{}
	if req.RemainQuota != nil {
		money["remain_quota"] = *req.RemainQuota
	}
	if req.PeriodQuotaLimit != nil {
		money["period_quota_limit"] = *req.PeriodQuotaLimit
	}
	if req.RemainQuotaNano != nil {
		money["remain_quota_nano"] = *req.RemainQuotaNano
	}
	if req.PeriodQuotaLimitNano != nil {
		money["period_quota_limit_nano"] = *req.PeriodQuotaLimitNano
	}
	if err := model.NormalizeTokenMoneyFields(money); err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	if v, ok := money["remain_quota"].(int64); ok {
		token.RemainQuota = v
	}
	if v, ok := money["remain_quota_remainder_nano"].(int64); ok {
		token.RemainQuotaRemainderNano = v
	}
	if v, ok := money["period_quota_limit"].(int64); ok {
		token.PeriodQuotaLimit = v
	}
	if v, ok := money["period_quota_limit_remainder_nano"].(int64); ok {
		token.PeriodQuotaLimitRemainderNano = v
	}
	if unlimited {
		token.RemainQuota, token.RemainQuotaRemainderNano = 0, 0
	}
	if err := model.IssueToken(token); err != nil {
		status := 500
		if errors.Is(err, model.ErrTokenModelPolicy) || errors.Is(err, model.ErrTokenPeriodPolicy) || errors.Is(err, model.ErrTokenPeriodBusy) {
			status = 400
		}
		common.ApiError(w, status, err.Error())
		return
	}
	out := maskedToken(token)
	out["key"] = token.PlaintextKey()
	common.ApiSuccess(w, out)
}

func ListTokens(w http.ResponseWriter, r *http.Request) {
	userID := int64(0)
	if !common.IsAdminRole(requestRole(r)) {
		userID = requestUserID(r)
	}
	tokens, err := model.ListTokens(userID)
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	data := make([]map[string]any, 0, len(tokens))
	for i := range tokens {
		data = append(data, maskedToken(&tokens[i]))
	}
	common.ApiSuccess(w, data)
}

func maskedToken(t *model.Token) map[string]any {
	out := map[string]any{
		"last_used_at":      t.LastUsedAt,
		"remain_quota_nano": common.QuotaMoney(t.RemainQuota, t.RemainQuotaRemainderNano).String(), "used_quota_nano": common.QuotaMoney(t.UsedQuota, t.UsedQuotaRemainderNano).String(), "period_quota_limit_nano": common.QuotaMoney(t.PeriodQuotaLimit, t.PeriodQuotaLimitRemainderNano).String(), "period_used_quota_nano": common.QuotaMoney(t.PeriodUsedQuota, t.PeriodUsedQuotaRemainderNano).String(), "period_reserved_quota_nano": common.QuotaMoney(t.PeriodReservedQuota, t.PeriodReservedQuotaRemainderNano).String(),
		"pending_quota": t.PendingQuota,
		"quota_period":  t.QuotaPeriod, "period_quota_limit": t.PeriodQuotaLimit, "quota_region": t.QuotaRegion, "quota_timezone": t.QuotaTimezone,
		"quota_period_id": t.QuotaPeriodID, "period_start": t.PeriodStart, "period_end": t.PeriodEnd, "period_used_quota": t.PeriodUsedQuota, "period_reserved_quota": t.PeriodReservedQuota,
		"id":                  t.ID,
		"user_id":             t.UserID,
		"name":                t.Name,
		"key":                 common.MaskKey(t.PlaintextKey()),
		"status":              t.Status,
		"group":               t.Group,
		"expired_time":        t.ExpiredTime,
		"remain_quota":        t.RemainQuota,
		"unlimited_quota":     t.UnlimitedQuota,
		"used_quota":          t.UsedQuota,
		"model_limits":        t.ModelLimits,
		"allow_ips":           t.AllowIps,
		"auto_groups":         t.AutoGroups,
		"smart_access":        t.AllowsSmartRouting(),
		"smart_candidates":    t.SmartCandidates,
		"created_at":          t.CreatedAt,
		"management_schema":   "owned_token_v1",
		"management_revision": model.TokenManagementRevision(t),
	}
	if t.PendingQuotaNano != "" {
		out["pending_quota_nano"] = t.PendingQuotaNano
	}
	return out
}

type tokenUpdateRequest struct {
	RemainQuotaNano      *string `json:"remain_quota_nano"`
	PeriodQuotaLimitNano *string `json:"period_quota_limit_nano"`
	ExpectedQuotaNano    *string `json:"expected_quota_nano"`
	QuotaPeriod          *string `json:"quota_period"`
	PeriodQuotaLimit     *int64  `json:"period_quota_limit"`
	QuotaRegion          *string `json:"quota_region"`
	SmartAccess          *bool   `json:"smart_access"`
	SmartCandidates      *string `json:"smart_candidates"`
	ID                   int64   `json:"id"`
	Name                 *string `json:"name"`
	RemainQuota          *int64  `json:"remain_quota"`
	ExpectedQuota        *int64  `json:"expected_quota"`
	UnlimitedQuota       *bool   `json:"unlimited_quota"`
	ExpiredTime          *int64  `json:"expired_time"`
	Group                *string `json:"group"`
	ModelLimits          *string `json:"model_limits"`
	AllowIps             *string `json:"allow_ips"`
	AutoGroups           *string `json:"auto_groups"`
	Status               *int    `json:"status"`
}

func UpdateToken(w http.ResponseWriter, r *http.Request) {
	var req tokenUpdateRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	if req.ID <= 0 {
		common.ApiError(w, http.StatusBadRequest, "token id is required")
		return
	}
	token, err := model.GetTokenByID(req.ID)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, "token not found")
		return
	}
	if !canManageToken(r, token) {
		common.ApiError(w, http.StatusForbidden, "cannot manage a token owned by another user")
		return
	}
	fields := map[string]any{}
	addTokenPeriodFields(fields, req)
	if req.SmartAccess != nil {
		fields["smart_access"] = *req.SmartAccess
	}
	if req.SmartCandidates != nil {
		fields["smart_candidates"] = strings.TrimSpace(*req.SmartCandidates)
	}
	// Track whether the caller explicitly set remain_quota (which needs
	// the optimistic-concurrency guard) vs. an implicit reset caused
	// by switching to unlimited_quota (which does not).
	quotaSetByUser := req.RemainQuotaNano != nil
	if req.Name != nil {
		fields["name"] = strings.TrimSpace(*req.Name)
	}
	if req.RemainQuota != nil {
		if *req.RemainQuota < 0 {
			common.ApiError(w, http.StatusBadRequest, "remain_quota must be >= 0")
			return
		}
		fields["remain_quota"] = *req.RemainQuota
		quotaSetByUser = true
	}
	if req.UnlimitedQuota != nil {
		fields["unlimited_quota"] = *req.UnlimitedQuota
		if *req.UnlimitedQuota {
			// Atomic reset alongside the flag; the guard below
			// skips remain_quota when it was set implicitly by
			// unlimited_quota, not explicitly by the caller.
			if req.RemainQuotaNano == nil {
				fields["remain_quota"] = int64(0)
			}
		} else if !*req.UnlimitedQuota && token.UnlimitedQuota && req.RemainQuota == nil && req.RemainQuotaNano == nil && (req.QuotaPeriod == nil || *req.QuotaPeriod == "never") {
			// Turning off unlimited without specifying a new balance
			// would leave remain_quota at 0 (from the unlimited reset),
			// effectively disabling the token. Require remain_quota.
			common.ApiError(w, http.StatusBadRequest, "remain_quota is required when disabling unlimited quota")
			return
		}
	}
	if req.ExpiredTime != nil {
		expired := *req.ExpiredTime
		if expired == 0 {
			expired = -1
		}
		if expired != -1 && expired < 0 {
			common.ApiError(w, http.StatusBadRequest, "invalid expired_time")
			return
		}
		fields["expired_time"] = expired
	}
	if req.Group != nil {
		group := strings.TrimSpace(*req.Group)
		if group != "" && group != common.AutoGroup && !setting.ContainsGroupRatio(group) {
			common.ApiError(w, http.StatusBadRequest, "group has no ratio configured")
			return
		}
		fields["group"] = group
	}
	if req.ModelLimits != nil {
		fields["model_limits"] = strings.TrimSpace(*req.ModelLimits)
	}
	if req.AllowIps != nil {
		ips := strings.TrimSpace(*req.AllowIps)
		if err := model.ValidateAllowIpsCount(ips); err != nil {
			common.ApiError(w, http.StatusBadRequest, err.Error())
			return
		}
		fields["allow_ips"] = ips
	}
	if req.AutoGroups != nil {
		autoGroups := strings.TrimSpace(*req.AutoGroups)
		for _, g := range model.SplitList(autoGroups) {
			if !setting.ContainsGroupRatio(g) {
				common.ApiError(w, http.StatusBadRequest, "auto_groups entry "+g+" has no ratio configured")
				return
			}
		}
		fields["auto_groups"] = autoGroups
	}
	if req.Status != nil {
		status := *req.Status
		if status != common.StatusEnabled && status != common.StatusDisabled {
			common.ApiError(w, http.StatusBadRequest, "invalid status")
			return
		}
		fields["status"] = status
	}
	group, autoGroups := token.Group, token.AutoGroups
	if value, ok := fields["group"]; ok {
		group = value.(string)
	}
	if value, ok := fields["auto_groups"]; ok {
		autoGroups = value.(string)
	}
	if group == common.AutoGroup && len(model.SplitList(autoGroups)) == 0 {
		common.ApiError(w, http.StatusBadRequest, "auto group requires auto_groups to be set")
		return
	}
	if (req.Group != nil || req.AutoGroups != nil) && !validateTokenGroupAccess(w, r, token.UserID, group, autoGroups) {
		return
	}
	if req.RemainQuotaNano != nil {
		fields["remain_quota_nano"] = *req.RemainQuotaNano
	}
	if err := model.NormalizeTokenMoneyFields(fields); err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	if req.UnlimitedQuota != nil && *req.UnlimitedQuota {
		fields["remain_quota"], fields["remain_quota_remainder_nano"] = int64(0), int64(0)
	}
	if quotaSetByUser && req.ExpectedQuota == nil && req.ExpectedQuotaNano == nil {
		common.ApiError(w, http.StatusBadRequest, "expected_quota is required when setting a balance")
		return
	}
	if len(fields) == 0 {
		common.ApiError(w, http.StatusBadRequest, "nothing to update")
		return
	}
	// Resolve the expected_quota: when switching to unlimited quota,
	// the implicit remain_quota=0 is written atomically with the flag
	// in a single guarded statement. The caller doesn't need to
	// provide expected_quota for this implicit reset; we inject the
	// value read at the start of the handler so the guard passes.
	expected := req.ExpectedQuota
	if expected == nil && req.UnlimitedQuota != nil && *req.UnlimitedQuota {
		current := token.RemainQuota
		expected = &current
	}
	var exact []string
	if req.ExpectedQuotaNano != nil {
		exact = append(exact, *req.ExpectedQuotaNano)
	}
	if req.RemainQuotaNano != nil && len(exact) == 0 {
		common.ApiError(w, 400, "expected_quota_nano is required for an exact balance edit")
		return
	}
	if err := model.UpdateTokenFieldsWithQuota(req.ID, fields, expected, exact...); err != nil {
		if err == model.ErrQuotaConflict {
			common.ApiError(w, http.StatusConflict, "balance changed; reload and confirm again")
			return
		}
		if errors.Is(err, model.ErrTokenModelPolicy) || errors.Is(err, model.ErrTokenPeriodPolicy) || errors.Is(err, model.ErrTokenPeriodBusy) {
			common.ApiError(w, 400, err.Error())
			return
		}
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	common.ApiSuccess(w, nil)
}

func addTokenPeriodFields(fields map[string]any, p tokenUpdateRequest) {
	if p.PeriodQuotaLimitNano != nil {
		fields["period_quota_limit_nano"] = *p.PeriodQuotaLimitNano
	}
	if p.QuotaPeriod != nil {
		fields["quota_period"] = strings.TrimSpace(*p.QuotaPeriod)
	}
	if p.PeriodQuotaLimit != nil {
		fields["period_quota_limit"] = *p.PeriodQuotaLimit
	}
	if p.QuotaRegion != nil {
		fields["quota_region"] = strings.TrimSpace(*p.QuotaRegion)
	}
}

func DeleteToken(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	token, err := model.GetTokenByID(id)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, "token not found")
		return
	}
	if !canManageToken(r, token) {
		common.ApiError(w, http.StatusForbidden, "cannot manage a token owned by another user")
		return
	}
	if err := model.DeleteToken(id); err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	common.ApiSuccess(w, nil)
}

// Validate the effective owner's scope even when an administrator edits a key.
// Unrelated edits remain possible after revocation so a key can still be disabled.
func validateTokenGroupAccess(w http.ResponseWriter, r *http.Request, ownerID int64, group, autoGroups string) bool {
	if group == "" {
		owner, err := model.GetUserByID(ownerID)
		if err != nil {
			common.ApiError(w, http.StatusInternalServerError, "token owner could not be verified")
			return false
		}
		group = owner.Group
		if group == "" {
			group = common.DefaultGroup
		}
	}
	groups := []string{group}
	if group == common.AutoGroup {
		groups = model.SplitList(autoGroups)
		if len(groups) == 0 {
			common.ApiError(w, http.StatusBadRequest, "auto group requires auto_groups to be set")
			return false
		}
	}
	for _, candidate := range groups {
		if candidate == common.AutoGroup || !setting.ContainsGroupRatio(candidate) {
			common.ApiError(w, http.StatusBadRequest, "group has no ratio configured")
			return false
		}
	}
	access, err := model.ServiceGroupAccess(r.Context(), groups, ownerID)
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, "group access could not be verified")
		return false
	}
	for _, candidate := range groups {
		if !access[candidate] {
			common.ApiError(w, http.StatusForbidden, "token owner cannot access the configured group")
			return false
		}
	}
	return true
}

func canManageToken(r *http.Request, token *model.Token) bool {
	return common.IsAdminRole(requestRole(r)) || token.UserID == requestUserID(r)
}

// RegenerateToken replaces the token key with a fresh sk-... value and
// returns the full token (with the plaintext key) — the only time the
// unmasked key is sent after creation. The old key is immediately
// invalid. Ownership or admin rights are required.
func RegenerateToken(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	token, err := model.GetTokenByID(id)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, "token not found")
		return
	}
	if !canManageToken(r, token) {
		common.ApiError(w, http.StatusForbidden, "cannot manage a token owned by another user")
		return
	}
	var newKey string
	for i := 0; i < 3; i++ {
		candidate := common.GenerateTokenKey()
		hash := common.HashKey(candidate)
		encrypted, encErr := common.Encrypt(candidate)
		if encErr != nil {
			common.ApiError(w, http.StatusInternalServerError, encErr.Error())
			return
		}
		err = model.UpdateTokenFields(id, map[string]any{"key": encrypted, "key_hash": hash})
		if err == nil {
			newKey = candidate
			break
		}
		if !strings.Contains(err.Error(), "UNIQUE constraint failed") {
			common.ApiError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	if newKey == "" {
		common.ApiError(w, http.StatusInternalServerError, "failed to generate a unique key")
		return
	}
	// Return the same shape as maskedToken (list/create), but
	// override the key with the plaintext — this is the only time
	// the unmasked key is sent after creation/regenerate.
	out := maskedToken(token)
	out["key"] = newKey
	common.ApiSuccess(w, out)
}
