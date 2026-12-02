package controller

import (
	"errors"
	"net/http"
	"starhub/common"
	"starhub/model"
)

func RegionRuntime(w http.ResponseWriter, r *http.Request) {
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
			model.RegionRuntimePolicy
			ExpectedRevision *int64 `json:"expected_revision"`
		}
		if !decodeResourceBody(w, r, &body) {
			return
		}
		if body.ExpectedRevision == nil {
			common.ApiError(w, 400, "expected_revision required")
			return
		}
		p, err := model.SaveRegionRuntime(r.Context(), body.RegionRuntimePolicy, *body.ExpectedRevision)
		if err != nil {
			status := 400
			if errors.Is(err, model.ErrRegionRuntimeConflict) {
				status = 409
			}
			common.ApiError(w, status, err.Error())
			return
		}
		common.ApiSuccess(w, p)
		return
	}
	p, err := model.ActiveRegionRuntime()
	if err != nil {
		common.ApiError(w, 503, "region runtime unavailable")
		return
	}
	common.ApiSuccess(w, p)
}
