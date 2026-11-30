package controller

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"slices"
	"sort"
	"strconv"

	"starhub/common"
	"starhub/model"
	"starhub/relay/dto"
)

type geminiCatalogModel struct {
	Name                       string   `json:"name"`
	BaseModelID                string   `json:"baseModelId"`
	DisplayName                string   `json:"displayName"`
	Description                string   `json:"description,omitempty"`
	InputTokenLimit            int64    `json:"inputTokenLimit,omitempty"`
	OutputTokenLimit           int64    `json:"outputTokenLimit,omitempty"`
	SupportedGenerationMethods []string `json:"supportedGenerationMethods"`
}

func ListGeminiModels(w http.ResponseWriter, r *http.Request) {
	fail := func(status int, code, message string) {
		dto.WriteRelayError(w, status, dto.InboundGemini, "invalid_request_error", code, message)
	}
	size := 50
	if values, ok := r.URL.Query()["pageSize"]; ok {
		if len(values) != 1 {
			fail(400, "invalid_page_size", "pageSize must be a single integer")
			return
		}
		value, err := strconv.ParseInt(values[0], 10, 32)
		if err != nil || value < 0 {
			fail(400, "invalid_page_size", "pageSize must be a nonnegative integer")
			return
		}
		if value > 0 {
			size = int(min(value, 1000))
		}
	}
	after := ""
	if values, ok := r.URL.Query()["pageToken"]; ok {
		if len(values) != 1 || len(values[0]) > 512 {
			fail(400, "invalid_page_token", "invalid pageToken")
			return
		}
		var cursor struct {
			After string `json:"after"`
			Size  int    `json:"size"`
		}
		raw, err := base64.RawURLEncoding.DecodeString(values[0])
		if err != nil || json.Unmarshal(raw, &cursor) != nil || cursor.Size != size {
			fail(400, "invalid_page_token", "pageToken must match pageSize")
			return
		}
		if _, _, err := dto.ParseGeminiPath("/v1beta/models/" + cursor.After + ":generateContent"); err != nil {
			fail(400, "invalid_page_token", "invalid pageToken")
			return
		}
		after = cursor.After
	}
	region, err := model.ActiveRegionProfile()
	if err != nil {
		fail(503, "region_unavailable", "active deployment policy is unavailable")
		return
	}
	group, _ := r.Context().Value(common.CtxUsingGroup).(string)
	groups := []string{group}
	if group == common.AutoGroup {
		groups, _ = r.Context().Value(common.CtxAutoGroups).([]string)
	}
	limits, _ := r.Context().Value(common.CtxTokenModelLimits).(string)
	token := model.Token{ModelLimits: limits}
	available := map[string]*model.ModelMeta{}
	for _, candidateGroup := range groups {
		names, err := model.ListNativeGeminiModels(r.Context(), candidateGroup)
		if err != nil {
			fail(503, "catalog_unavailable", "model catalog is unavailable")
			return
		}
		for _, name := range names {
			if !token.AllowsModel(name) {
				continue
			}
			if _, _, err := dto.ParseGeminiPath("/v1beta/models/" + name + ":generateContent"); err != nil {
				continue
			}
			meta, _, err := model.GetModelMeta(name)
			if err != nil {
				fail(503, "catalog_unavailable", "model metadata is unavailable")
				return
			}
			if !region.ModelVisible(name, meta) || meta != nil && len(meta.Groups()) > 0 && !slices.Contains(meta.Groups(), candidateGroup) {
				continue
			}
			available[name] = meta
		}
	}
	names := make([]string, 0, len(available))
	for name := range available {
		names = append(names, name)
	}
	sort.Strings(names)
	getName := r.PathValue("model")
	if getName != "" {
		meta, ok := available[getName]
		if !ok {
			fail(404, "model_not_found", "model is not available")
			return
		}
		common.WriteJSON(w, 200, geminiModelProjection(getName, meta))
		return
	}
	start := sort.Search(len(names), func(i int) bool { return names[i] > after })
	end := min(len(names), start+size)
	items := make([]geminiCatalogModel, 0, end-start)
	for _, name := range names[start:end] {
		items = append(items, geminiModelProjection(name, available[name]))
	}
	response := map[string]any{"models": items}
	if end < len(names) {
		raw, _ := json.Marshal(struct {
			After string `json:"after"`
			Size  int    `json:"size"`
		}{names[end-1], size})
		response["nextPageToken"] = base64.RawURLEncoding.EncodeToString(raw)
	}
	common.WriteJSON(w, 200, response)
}

func geminiModelProjection(name string, meta *model.ModelMeta) geminiCatalogModel {
	result := geminiCatalogModel{Name: "models/" + name, BaseModelID: name, DisplayName: name, SupportedGenerationMethods: []string{"generateContent", "streamGenerateContent"}}
	if meta != nil {
		if meta.DisplayName != "" {
			result.DisplayName = meta.DisplayName
		}
		result.Description, result.InputTokenLimit, result.OutputTokenLimit = meta.Description, meta.MaxInput, meta.MaxOutput
	}
	return result
}
