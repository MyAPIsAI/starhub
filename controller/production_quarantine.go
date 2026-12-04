package controller

import (
	"net/http"

	"starhub/common"
	"starhub/model"
)

func GetProductionQuarantine(w http.ResponseWriter, r *http.Request) {
	if !requireGatewayRoot(w, r) {
		return
	}
	rows, err := model.ReadQuarantinedProductionAttempts(r.Context())
	if err != nil {
		common.ApiError(w, 503, "production quarantine could not be read")
		return
	}
	common.ApiSuccess(w, map[string]any{"items": rows, "limit": 64})
}

func RequeueProductionQuarantine(w http.ResponseWriter, r *http.Request) {
	if !requireGatewayRoot(w, r) {
		return
	}
	var input struct {
		IDs []string `json:"attempt_ids"`
	}
	if !decodeJSONBody(w, r, &input) {
		return
	}
	if err := model.RequeueProductionAttempts(r.Context(), input.IDs); err != nil {
		common.ApiError(w, 409, "quarantine changed or selection is invalid; refresh and review")
		return
	}
	common.ApiSuccess(w, map[string]any{"requeued": len(input.IDs), "delivered": false})
}
