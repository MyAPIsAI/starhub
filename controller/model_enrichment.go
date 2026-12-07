package controller

import (
	"net/http"
	"strconv"
	"strings"
	"unicode"

	"starhub/common"
	"starhub/model"
)

func ConfigureModelEnrichment(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "administrator required")
		return
	}
	var input struct {
		Model                   string `json:"model"`
		ExpectedRevision        *int64 `json:"expected_revision"`
		ExpectedCatalogRevision *int64 `json:"expected_catalog_revision"`
		Provider                string `json:"provider"`
		OfficialModel           string `json:"official_model"`
		Region                  string `json:"region"`
		Version                 string `json:"version"`
		Locked                  bool   `json:"locked"`
	}
	if !decodeResourceBody(w, r, &input) {
		return
	}
	validText := func(v string, max int) bool {
		return len(v) <= max && v == strings.TrimSpace(v) && !strings.ContainsFunc(v, unicode.IsControl)
	}
	if input.ExpectedRevision == nil || *input.ExpectedRevision < 1 || input.ExpectedCatalogRevision == nil || *input.ExpectedCatalogRevision < 0 || *input.ExpectedCatalogRevision >= 1<<53-1 || !validText(input.Model, 128) || input.Model == "" || !validText(input.OfficialModel, 128) || !validText(input.Version, 128) {
		common.ApiError(w, 400, "invalid model enrichment binding")
		return
	}
	if input.Provider != "" && input.Provider != "deepseek" && input.Provider != "zai" && input.Provider != "kimi" || input.Provider != "" && (input.OfficialModel == "" || input.Region != "global") || input.Provider == "" && (input.OfficialModel != "" || input.Version != "" || input.Region != "") {
		common.ApiError(w, 400, "unsupported official provider or region")
		return
	}
	if err := model.ConfigureModelEnrichment(r.Context(), input.Model, *input.ExpectedRevision, input.Provider, input.OfficialModel, input.Region, input.Version, input.Locked, *input.ExpectedCatalogRevision); err != nil {
		modelMetadataError(w, err)
		return
	}
	common.ApiSuccess(w, map[string]bool{"queued": !input.Locked})
}

func GetModelEnrichmentHistory(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "administrator required")
		return
	}
	before := int64(0)
	if raw := r.URL.Query().Get("before"); raw != "" {
		value, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || value < 1 || value >= 1<<53-1 {
			common.ApiError(w, 400, "invalid history cursor")
			return
		}
		before = value
	}
	rows, err := model.ReadModelEnrichmentHistory(r.Context(), r.URL.Query().Get("model"), before)
	if err != nil {
		common.ApiError(w, 400, "invalid model enrichment history scope")
		return
	}
	common.ApiSuccess(w, rows)
}
