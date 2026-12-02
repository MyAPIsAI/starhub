package controller

import (
	"errors"
	"net/http"
	"starhub/common"
	"starhub/model"
)

func ModelListings(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "administrator required")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method == http.MethodPut {
		var body struct {
			Model            string `json:"model"`
			Listed           *bool  `json:"listed"`
			ExpectedRevision *int64 `json:"expected_revision"`
		}
		if !decodeResourceBody(w, r, &body) {
			return
		}
		if body.Listed == nil || body.ExpectedRevision == nil {
			common.ApiError(w, 400, "listed and expected_revision are required")
			return
		}
		row, err := model.SaveModelListing(r.Context(), body.Model, *body.Listed, *body.ExpectedRevision)
		if err != nil {
			status := 400
			if errors.Is(err, model.ErrModelListingConflict) {
				status = 409
			}
			common.ApiError(w, status, err.Error())
			return
		}
		common.ApiSuccess(w, row)
		return
	}
	rows, err := model.ReadModelListings(r.Context())
	if err != nil {
		common.ApiError(w, 503, "model listings unavailable")
		return
	}
	common.ApiSuccess(w, map[string]any{"schema": "model_listings_v1", "items": rows})
}
