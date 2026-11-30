package controller

import (
	"errors"
	"net/http"
	"starhub/common"
	"starhub/model"
)

func OfficialReferenceImport(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Snapshot         model.OfficialImport `json:"snapshot"`
		ExpectedRevision *int64               `json:"expected_revision"`
	}
	if !decodeResourceBody(w, r, &req) {
		return
	}
	if r.Method == http.MethodPut && req.ExpectedRevision == nil {
		common.ApiError(w, 400, "expected_revision is required")
		return
	}
	if r.Method == http.MethodPost {
		req.ExpectedRevision = nil
	}
	result, err := model.ImportOfficialReferences(r.Context(), req.Snapshot, req.ExpectedRevision)
	if err != nil {
		if errors.Is(err, model.ErrModelMetadataConflict) {
			modelMetadataError(w, err)
		} else {
			common.ApiError(w, 400, err.Error())
		}
		return
	}
	common.ApiSuccess(w, result)
}
