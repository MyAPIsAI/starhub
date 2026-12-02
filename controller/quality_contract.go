package controller

import (
	"encoding/json"
	"errors"
	"net/http"
	"starhub/common"
	"starhub/model"
	"strconv"
	"time"
)

func UserQualityContracts(w http.ResponseWriter, r *http.Request) {
	now := time.Now().UTC()
	from := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC).Unix()
	until := now.Unix() + 1
	var err error
	if v := r.URL.Query().Get("from"); v != "" {
		from, err = strconv.ParseInt(v, 10, 64)
		if err != nil {
			common.ApiError(w, 400, "invalid window")
			return
		}
	}
	if v := r.URL.Query().Get("until"); v != "" {
		until, err = strconv.ParseInt(v, 10, 64)
		if err != nil {
			common.ApiError(w, 400, "invalid window")
			return
		}
	}
	if from < 0 || until <= from || until-from > 31*86400 {
		common.ApiError(w, 400, "select at most 31 UTC days")
		return
	}
	report, err := model.ReadQualityContracts(r.Context(), requestUserID(r), from, until)
	if err != nil {
		common.ApiError(w, 500, "contract report unavailable; narrow the window")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	common.ApiSuccess(w, report)
}
func QualityContractPublication(w http.ResponseWriter, r *http.Request) {
	if requestRole(r) != common.RoleRoot {
		common.ApiError(w, 403, "root access required")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method == http.MethodGet {
		heads := []model.QualityContractHead{}
		if err := model.DB.WithContext(r.Context()).Order("group_id").Find(&heads).Error; err != nil {
			common.ApiError(w, 500, "contract revisions unavailable")
			return
		}
		common.ApiSuccess(w, heads)
		return
	}
	var body struct {
		model.QualityContract
		ExpectedRevision *int64 `json:"expected_revision"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
	dec.DisallowUnknownFields()
	if dec.Decode(&body) != nil || body.ExpectedRevision == nil {
		common.ApiError(w, 400, "contract and expected_revision required")
		return
	}
	c, err := model.PublishQualityContract(r.Context(), body.QualityContract, *body.ExpectedRevision, time.Now().UTC())
	if errors.Is(err, model.ErrQualityContractConflict) {
		common.ApiError(w, 409, err.Error())
		return
	}
	if err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	common.ApiSuccess(w, c)
}
