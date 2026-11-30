package controller

import (
	"errors"
	"net/http"
	"starhub/common"
	"starhub/model"
)

func ModelIdentifierCorrection(w http.ResponseWriter, r *http.Request) {
	var req struct {
		OldModel      string `json:"old_model"`
		NewModel      string `json:"new_model"`
		Digest        string `json:"digest"`
		PricingPolicy string `json:"pricing_policy"`
	}
	if !decodeResourceBody(w, r, &req) {
		return
	}
	var result *model.ModelIdentifierPreview
	var err error
	if r.Method == http.MethodPost {
		result, err = model.PreviewModelIdentifier(r.Context(), req.OldModel, req.NewModel)
	} else {
		actor, _ := r.Context().Value(common.CtxUserID).(int64)
		result, err = model.CorrectModelIdentifier(r.Context(), req.OldModel, req.NewModel, req.Digest, actor, req.PricingPolicy)
	}
	if err != nil {
		status := 400
		if errors.Is(err, model.ErrModelIdentifierConflict) {
			status = 409
		}
		common.ApiError(w, status, err.Error())
		return
	}
	common.ApiSuccess(w, result)
}
