package controller

import (
	"errors"
	"net/http"
	"os"

	"starhub/common"
	"starhub/config"
	"starhub/model"
	"starhub/service"
)

func GetResourceEntryImport(w http.ResponseWriter, r *http.Request) {
	cfg, err := config.LoadResourceEntryImport(os.Getenv)
	if err != nil {
		common.ApiError(w, http.StatusServiceUnavailable, "resource entry import configuration is invalid")
		return
	}
	status, err := model.ReadResourceEntryImportStatus(r.Context())
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, "resource entry import state is unavailable")
		return
	}
	common.ApiSuccess(w, map[string]any{"configured": cfg.BaseURL != "", "interval_seconds": cfg.Interval.Seconds(), "status": status})
}

func PullResourceEntryImport(w http.ResponseWriter, r *http.Request) {
	// Targets and credentials come exclusively from operator configuration.
	var body struct{}
	if !decodeResourceBody(w, r, &body) {
		return
	}
	receipt, err := service.PullResourceEntries(r.Context())
	if err != nil {
		switch {
		case errors.Is(err, service.ErrResourceEntryImportConfiguration):
			common.ApiError(w, http.StatusServiceUnavailable, err.Error())
		case errors.Is(err, service.ErrResourceEntryExportUnavailable):
			common.ApiError(w, http.StatusBadGateway, err.Error())
		case errors.Is(err, model.ErrResourceConflict):
			common.ApiError(w, http.StatusConflict, err.Error())
		case errors.Is(err, model.ErrInvalidResource):
			common.ApiError(w, http.StatusBadRequest, err.Error())
		default:
			common.ApiError(w, http.StatusInternalServerError, "resource entry import persistence failed")
		}
		return
	}
	common.ApiSuccess(w, receipt)
}
