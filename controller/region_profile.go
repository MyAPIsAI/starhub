package controller

import (
	"encoding/json"
	"errors"
	"net/http"

	"starhub/common"
	"starhub/model"
	"starhub/service"
)

type saveRegionProfileRequest struct {
	ID                 string `json:"id"`
	Name               string `json:"name"`
	DefaultLanguage    string `json:"default_language"`
	SupportedLanguages string `json:"supported_languages"`
	Currency           string `json:"currency"`
	Timezone           string `json:"timezone"`
	CountryCode        string `json:"country_code"`
	AllowedVendors     string `json:"allowed_vendors"`
	AllowedModels      string `json:"allowed_models"`
	AuthPlugins        string `json:"auth_plugins"`
	PaymentPlugins     string `json:"payment_plugins"`
	LegalVersion       string `json:"legal_version"`
	FeatureFlags       string `json:"feature_flags"`
	Enabled            *bool  `json:"enabled"`
	ExpectedRevision   *int64 `json:"expected_revision"`
}

// ActiveRegionPublicHandler exposes locale and enabled entry points only.
// Private model lists and operator configuration are not part of this response.
func ActiveRegionPublicHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	profile, err := model.ActiveRegionProfile()
	if err != nil {
		common.ApiError(w, 503, "active deployment policy is unavailable")
		return
	}
	var flags map[string]bool
	if err := json.Unmarshal([]byte(profile.FeatureFlags), &flags); err != nil {
		common.ApiError(w, 503, "active deployment policy is unavailable")
		return
	}
	runtime, runtimeErr := model.ActiveRegionRuntime()
	if runtimeErr != nil {
		common.ApiError(w, 503, "region runtime unavailable")
		return
	}
	common.ApiSuccess(w, map[string]any{"runtime_policy": runtime, "id": profile.ID, "revision": profile.Revision, "default_language": profile.DefaultLanguage, "supported_languages": profile.SupportedLanguageList(), "currency": profile.Currency, "accounting_currency": "USD", "timezone": profile.Timezone, "country_code": profile.CountryCode, "legal_version": profile.LegalVersion, "feature_flags": flags, "registration_enabled": profile.FeatureEnabled("registration"), "phone_login_enabled": profile.FeatureEnabled("sms") && profile.AuthEnabled("sms") && service.SMSAvailableForCountry(profile.CountryCode)})
}

// ListRegionProfilesHandler handles GET /api/region-profile.
// Admin-only: lists all region profiles.
func ListRegionProfilesHandler(w http.ResponseWriter, r *http.Request) {
	profiles, err := model.ListRegionProfiles()
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	common.ApiSuccess(w, profiles)
}

// GetRegionProfileHandler handles GET /api/region-profile/{id}.
func GetRegionProfileHandler(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if id == "" {
		common.ApiError(w, http.StatusBadRequest, "region profile id is required")
		return
	}
	profile, err := model.GetRegionProfile(id)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, err.Error())
		return
	}
	common.ApiSuccess(w, profile)
}

// SaveRegionProfileHandler handles PUT /api/region-profile.
// Root-only: creates or updates a region profile with optimistic concurrency.
func SaveRegionProfileHandler(w http.ResponseWriter, r *http.Request) {
	if requestRole(r) != common.RoleRoot {
		common.ApiError(w, 403, "root role required")
		return
	}
	var req saveRegionProfileRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	if req.ExpectedRevision == nil || *req.ExpectedRevision < 0 {
		common.ApiError(w, 400, "expected_revision is required and must be nonnegative")
		return
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	profile := &model.RegionProfile{
		ID:                 req.ID,
		Name:               req.Name,
		DefaultLanguage:    req.DefaultLanguage,
		SupportedLanguages: req.SupportedLanguages,
		Currency:           req.Currency,
		Timezone:           req.Timezone,
		CountryCode:        req.CountryCode,
		AllowedVendors:     req.AllowedVendors,
		AllowedModels:      req.AllowedModels,
		AuthPlugins:        req.AuthPlugins,
		PaymentPlugins:     req.PaymentPlugins,
		LegalVersion:       req.LegalVersion,
		FeatureFlags:       req.FeatureFlags,
		Enabled:            enabled,
	}
	if err := model.SaveRegionProfileByActor(profile, *req.ExpectedRevision, requestUserID(r)); err != nil {
		if errors.Is(err, model.ErrRegionFeatureConflict) {
			common.ApiError(w, http.StatusConflict, err.Error())
			return
		}
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	common.ApiSuccess(w, profile)
}

// DeleteRegionProfileHandler handles DELETE /api/region-profile/{id}.
// Root-only: deletes a region profile (refuses last enabled).
func DeleteRegionProfileHandler(w http.ResponseWriter, r *http.Request) {
	if requestRole(r) != common.RoleRoot {
		common.ApiError(w, 403, "root role required")
		return
	}
	var body struct {
		ExpectedRevision *int64 `json:"expected_revision"`
	}
	if !decodeResourceBody(w, r, &body) {
		return
	}
	if body.ExpectedRevision == nil || *body.ExpectedRevision < 0 {
		common.ApiError(w, 400, "expected_revision is required and must be nonnegative")
		return
	}
	id := r.PathValue("id")
	if id == "" {
		common.ApiError(w, http.StatusBadRequest, "region profile id is required")
		return
	}
	if err := model.DeleteRegionProfileIfRevision(id, *body.ExpectedRevision); err != nil {
		common.ApiError(w, http.StatusConflict, err.Error())
		return
	}
	common.ApiSuccess(w, nil)
}
