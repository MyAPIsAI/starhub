package controller

import (
	"errors"
	"net/http"
	"starhub/common"
	"starhub/model"
	"time"
)

func RoutingFleet(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "admin role required")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method == http.MethodPut {
		if requestRole(r) != common.RoleRoot {
			common.ApiError(w, 403, "root role required")
			return
		}
		var body struct {
			model.RoutingFleetPolicy
			ExpectedRevision *int64 `json:"expected_revision"`
		}
		if !decodeResourceBody(w, r, &body) {
			return
		}
		if body.ExpectedRevision == nil {
			common.ApiError(w, 400, "expected_revision required")
			return
		}
		_, err := model.SaveRoutingFleetPolicy(r.Context(), body.RoutingFleetPolicy, *body.ExpectedRevision)
		if err != nil {
			status := 400
			if errors.Is(err, model.ErrRoutingFleetConflict) {
				status = 409
			}
			common.ApiError(w, status, err.Error())
			return
		}
	}
	result, err := model.ReadRoutingFleet(r.Context(), time.Now())
	if err != nil {
		common.ApiError(w, 503, "fleet observation unavailable")
		return
	}
	common.ApiSuccess(w, result)
}

func RoutingResourceWindow(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "admin role required")
		return
	}
	result, err := model.ReadRoutingResourceWindow(r.Context(), time.Now())
	if err != nil {
		common.ApiError(w, 503, "resource observations unavailable")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	common.ApiSuccess(w, result)
}

func RecordRoutingTierEvent(w http.ResponseWriter, r *http.Request) {
	var body model.RoutingTierEvent
	if !decodeResourceBody(w, r, &body) {
		return
	}
	if err := model.RecordRoutingTierEvent(r.Context(), body, time.Now()); err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	common.ApiSuccess(w, map[string]bool{"recorded": true})
}
func RoutingTierComparisons(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "admin role required")
		return
	}
	rows, err := model.ReadRoutingTierComparisons(r.Context(), time.Now())
	if err != nil {
		common.ApiError(w, 503, "tier comparison unavailable")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	common.ApiSuccess(w, map[string]any{"rows": rows, "event_limit": 200, "retention_hours": 24})
}
