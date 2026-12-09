package controller

import (
	"errors"
	"math/big"
	"net/http"
	"strconv"

	"starhub/common"
	"starhub/model"
	"starhub/pkg/taskpricing"
	"starhub/relay"
	"starhub/setting"
)

func GetVideoPricing(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	state, err := model.ReadVideoPolicy(r.Context(), r.PathValue("model"))
	if err != nil {
		common.ApiError(w, 400, "model video-pricing state is unavailable")
		return
	}
	common.ApiSuccess(w, state)
}

func UpdateVideoPricing(w http.ResponseWriter, r *http.Request) {
	var input struct {
		ExpectedVersion     *int64             `json:"expected_version"`
		Policy              taskpricing.Policy `json:"policy"`
		RemoveTokenSchedule bool               `json:"remove_token_schedule"`
		RollbackVersion     *int64             `json:"rollback_version"`
	}
	if !decodeResourceBody(w, r, &input) {
		return
	}
	if input.ExpectedVersion == nil {
		common.ApiError(w, 400, "expected_version is required")
		return
	}
	actor, _ := r.Context().Value(common.CtxUserID).(int64)
	var version int64
	var err error
	if input.RollbackVersion != nil {
		version, err = model.RollbackVideoPolicy(r.Context(), r.PathValue("model"), *input.RollbackVersion, *input.ExpectedVersion, actor)
	} else {
		version, err = model.SaveVideoPolicy(r.Context(), r.PathValue("model"), input.Policy, *input.ExpectedVersion, actor, input.RemoveTokenSchedule)
	}
	if err != nil {
		status := 400
		if errors.Is(err, model.ErrOptionVersionConflict) {
			status = 409
		}
		common.ApiError(w, status, err.Error())
		return
	}
	loaded := model.LoadOptionsToSettings() == nil
	common.ApiSuccess(w, map[string]any{"version": version, "loaded_version": model.LoadedOptionVersion(), "current_process_loaded": loaded, "other_instances": "check_configuration_status"})
}

func PreviewVideoPricing(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	var input struct {
		Policy taskpricing.Policy `json:"policy"`
		Facts  map[string]string  `json:"facts"`
		Group  string             `json:"group"`
		Status string             `json:"status"`
	}
	if !decodeResourceBody(w, r, &input) {
		return
	}
	if err := input.Policy.Validate(); err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	normalized, err := input.Policy.Normalized()
	if err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	input.Policy = normalized
	if !setting.ContainsGroupRatio(input.Group) {
		common.ApiError(w, 400, "select a configured service group")
		return
	}
	if seconds, ok := input.Facts["seconds"]; ok {
		value, valid := new(big.Rat).SetString(seconds)
		if !valid || value.Sign() < 0 || value.Cmp(big.NewRat(int64(input.Policy.MaxSeconds), 1)) > 0 {
			common.ApiError(w, 400, "sample duration exceeds this contract's bounds")
			return
		}
		input.Facts["total_output_seconds"] = seconds
	}
	if input.Facts == nil {
		input.Facts = map[string]string{}
	}
	input.Facts["n"] = "1"
	input.Facts["output_count"] = "0"
	input.Facts["task_status"] = "0"
	if input.Status == "succeeded" {
		input.Facts["output_count"] = "1"
		input.Facts["task_status"] = "1"
	} else if input.Status == "cancelled" {
		input.Facts["task_status"] = "0.5"
	}
	if a, ok := input.Facts["prompt_tokens"]; ok {
		if b, ok := input.Facts["completion_tokens"]; ok {
			x, e1 := strconv.ParseInt(a, 10, 64)
			y, e2 := strconv.ParseInt(b, 10, 64)
			if e1 != nil || e2 != nil || x < 0 || y < 0 || x > 1<<53-1-y {
				common.ApiError(w, 400, "invalid sample token totals")
				return
			}
			input.Facts["total_tokens"] = strconv.FormatInt(x+y, 10)
		}
	}
	if _, err := model.ReadVideoPolicy(r.Context(), r.PathValue("model")); err != nil {
		common.ApiError(w, 400, "model is unavailable")
		return
	}
	pd := relay.NewPriceDataWithUserGroup(r.PathValue("model"), input.Group, "")
	pd.TaskPolicy = &input.Policy
	pd.AmountUnit = common.MoneyUnitNano
	actual, evidence, err := relay.VideoPolicyCharge(pd, input.Facts, input.Status, "")
	if err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	reserve, err := relay.VideoReservation(pd)
	if input.Policy.Schema == 2 {
		reserve, err = relay.VideoReservationForFacts(pd, input.Facts)
	}
	if err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	base := "0"
	if evidence.RefundReason == "" && (input.Status == "succeeded" || (input.Status == "failed" && input.Policy.OnFailure == "usage") || (input.Status == "cancelled" && input.Policy.OnCancel == "usage")) {
		amount, err := input.Policy.BaseUSD(input.Facts)
		if err != nil {
			common.ApiError(w, 400, err.Error())
			return
		}
		base = amount.FloatString(9)
	}
	common.ApiSuccess(w, map[string]any{"schema": input.Policy.Schema, "policy": input.Policy, "version": pd.PriceVersion, "base_usd": base, "final_nano": strconv.FormatInt(actual, 10), "reserve_nano": strconv.FormatInt(max(int64(1), reserve), 10), "evidence": evidence, "group": input.Group, "time_window": pd.TimeAdjustment.WindowID})
}

// CompileVideoPricing validates and normalizes a draft without reserving money.
func CompileVideoPricing(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	var input struct {
		Policy taskpricing.Policy `json:"policy"`
	}
	if !decodeResourceBody(w, r, &input) {
		return
	}
	if _, err := model.ReadVideoPolicy(r.Context(), r.PathValue("model")); err != nil {
		common.ApiError(w, 400, "model is unavailable")
		return
	}
	validation := input.Policy
	if validation.MaxChargeUSD == "" {
		validation.MaxChargeUSD = "0"
	}
	if err := validation.Validate(); err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	policy, err := input.Policy.Normalized()
	if err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	common.ApiSuccess(w, map[string]any{"policy": policy})
}
