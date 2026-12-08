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
		case errors.Is(err, service.ErrResourceEntryImportConfiguration), errors.Is(err, model.ErrResourceEntryTakeoverBackup):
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

func PreviewResourceEntryTakeover(w http.ResponseWriter, r *http.Request) {
	if r.Context().Value(common.CtxRole) != common.RoleRoot {
		common.ApiError(w, http.StatusForbidden, "root privilege required for catalog takeover")
		return
	}
	var body struct{}
	if !decodeResourceBody(w, r, &body) {
		return
	}
	preview, _, err := service.ResourceEntryTakeover(r.Context(), "", 0)
	if err != nil {
		writeResourceEntryError(w, err)
		return
	}
	common.ApiSuccess(w, preview)
}

func CommitResourceEntryTakeover(w http.ResponseWriter, r *http.Request) {
	if r.Context().Value(common.CtxRole) != common.RoleRoot {
		common.ApiError(w, http.StatusForbidden, "root privilege required for catalog takeover")
		return
	}
	var body struct {
		ReviewDigest string `json:"review_digest"`
	}
	if !decodeResourceBody(w, r, &body) {
		return
	}
	if len(body.ReviewDigest) != 64 {
		common.ApiError(w, http.StatusBadRequest, "a takeover preview is required")
		return
	}
	actorID, _ := r.Context().Value(common.CtxUserID).(int64)
	_, receipt, err := service.ResourceEntryTakeover(r.Context(), body.ReviewDigest, actorID)
	if err != nil {
		writeResourceEntryError(w, err)
		return
	}
	common.ApiSuccess(w, receipt)
}

func writeResourceEntryError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, service.ErrResourceEntryImportConfiguration), errors.Is(err, model.ErrResourceEntryTakeoverBackup):
		common.ApiError(w, http.StatusServiceUnavailable, err.Error())
	case errors.Is(err, service.ErrResourceEntryExportUnavailable):
		common.ApiError(w, http.StatusBadGateway, err.Error())
	case errors.Is(err, model.ErrResourceConflict):
		common.ApiError(w, http.StatusConflict, err.Error())
	case errors.Is(err, model.ErrInvalidResource):
		common.ApiError(w, http.StatusBadRequest, err.Error())
	default:
		common.ApiError(w, http.StatusInternalServerError, "resource entry takeover failed")
	}
}
