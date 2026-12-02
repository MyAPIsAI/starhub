package controller

import (
	"errors"
	"net/http"
	"os"

	"github.com/nyaruka/phonenumbers/v2"
	"starhub/common"
	"starhub/model"
	"starhub/service"
)

func RegionProfileOverview(w http.ResponseWriter, r *http.Request) {
	if requestRole(r) != common.RoleAdmin && requestRole(r) != common.RoleRoot {
		common.ApiError(w, 403, "admin role required")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	id := model.ActiveRegionID()
	profile, err := model.GetRegionProfile(id)
	persisted := true
	if errors.Is(err, model.ErrRegionProfileNotFound) && os.Getenv("STARHUB_REGION_PROFILE") == "" {
		profile, err = model.ActiveRegionProfile()
		persisted = false
	}
	if err != nil {
		common.ApiError(w, 503, "deployment region profile unavailable")
		return
	}
	history, err := model.ReadRegionFeatureHistory(r.Context(), id)
	if err != nil {
		common.ApiError(w, 500, "region revision history unavailable")
		return
	}
	_, policyError := model.ActiveRegionProfile()
	available := policyError == nil
	common.ApiSuccess(w, map[string]any{"active_id": id, "profile": profile, "persisted": persisted, "history": history,
		"policy_available":       available,
		"country_calling_code":   phonenumbers.GetCountryCodeForRegion(profile.CountryCode),
		"password_login_allowed": available && profile.FeatureEnabled("password_login") && profile.AuthEnabled("password"),
		"phone_login_available":  available && profile.FeatureEnabled("sms") && profile.AuthEnabled("sms") && service.SMSAvailableForCountry(profile.CountryCode),
		"accounting_currency":    "USD"})
}

func SaveRegionProfileFeatures(w http.ResponseWriter, r *http.Request) {
	if requestRole(r) != common.RoleRoot {
		common.ApiError(w, 403, "root role required")
		return
	}
	var body struct {
		ExpectedProfileID string           `json:"expected_profile_id"`
		ExpectedRevision  *int64           `json:"expected_revision"`
		Features          map[string]*bool `json:"features"`
	}
	if !decodeResourceBody(w, r, &body) {
		return
	}
	if body.ExpectedRevision == nil || body.ExpectedProfileID == "" {
		common.ApiError(w, 400, "expected_profile_id and expected_revision are required")
		return
	}
	features := make(map[string]bool, len(body.Features))
	for key, value := range body.Features {
		if value == nil {
			common.ApiError(w, 400, "feature values must be booleans")
			return
		}
		features[key] = *value
	}
	profile, err := model.SaveActiveRegionFeatures(r.Context(), body.ExpectedProfileID, *body.ExpectedRevision, features, requestUserID(r))
	if err != nil {
		if errors.Is(err, model.ErrRegionFeatureConflict) {
			common.ApiError(w, 409, err.Error())
			return
		}
		common.ApiError(w, 400, "region feature update could not be applied")
		return
	}
	common.ApiSuccess(w, profile)
}
