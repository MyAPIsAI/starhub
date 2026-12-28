package controller

import (
	"errors"
	"net/http"
	"strconv"

	"starhub/common"
	"starhub/model"
)

func ChannelInstances(w http.ResponseWriter, r *http.Request) {
	channelID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || channelID <= 0 {
		common.ApiError(w, http.StatusBadRequest, "invalid channel ID")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method == http.MethodGet {
		data, err := model.ReadLocalResourceCatalog(r.Context(), channelID)
		if err != nil {
			channelInstanceError(w, err)
			return
		}
		common.ApiSuccess(w, data)
		return
	}
	var req struct {
		ConfigurationRevision int64                       `json:"configuration_revision,string"`
		Initialize            bool                        `json:"initialize"`
		Retire                bool                        `json:"retire"`
		Instance              model.LocalResourceInstance `json:"instance"`
	}
	if !decodeJSONBody(w, r, &req) {
		return
	}
	if req.Initialize && (req.Retire || req.Instance.ID != 0) || req.ConfigurationRevision < 0 || req.Instance.ID < 0 || req.Instance.Revision < 0 {
		common.ApiError(w, http.StatusBadRequest, "invalid instance action")
		return
	}
	result, err := model.SaveLocalResource(r.Context(), channelID, req.ConfigurationRevision, req.Instance, req.Retire, req.Initialize)
	if err != nil {
		channelInstanceError(w, err)
		return
	}
	common.ApiSuccess(w, result)
}

func channelInstanceError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, model.ErrChannelNotFound):
		common.ApiError(w, http.StatusNotFound, "channel not found")
	case errors.Is(err, model.ErrLocalResourceConflict) || errors.Is(err, model.ErrLocalResourceUnavailable):
		common.ApiError(w, http.StatusConflict, err.Error())
	case errors.Is(err, model.ErrInvalidLocalResource):
		common.ApiError(w, http.StatusBadRequest, err.Error())
	default:
		common.ApiError(w, http.StatusServiceUnavailable, "instance directory is unavailable")
	}
}
