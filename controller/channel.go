package controller

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strings"

	"starhub/common"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/service"
)

type channelPayload struct {
	ExternalChannelID  *string                                   `json:"external_channel_id"`
	EndpointCode       *string                                   `json:"endpoint_code"`
	TrafficPolicy      *common.ChannelTrafficPolicy              `json:"traffic_policy"`
	Category           *string                                   `json:"category"`
	Vendor             *string                                   `json:"vendor"`
	SupportedProtocols *[]string                                 `json:"supported_protocols"`
	BillingPolicy      *common.ChannelBillingPolicy              `json:"billing_policy"`
	Name               string                                    `json:"name"`
	TaskPluginID       *int64                                    `json:"task_plugin_id"`
	Type               *int                                      `json:"type"`
	Key                string                                    `json:"key"`
	KeyMode            string                                    `json:"key_mode"`
	APIVersion         *string                                   `json:"api_version"`
	BaseURL            string                                    `json:"base_url"`
	Models             string                                    `json:"models"`
	ModelCapabilities  *map[string]string                        `json:"model_capabilities"`
	ModelObservations  *map[string]model.ChannelModelObservation `json:"model_observations"`
	Group              string                                    `json:"group"`
	Status             *int                                      `json:"status"`
	Priority           *int64                                    `json:"priority"`
	Weight             *int64                                    `json:"weight"`
}

var arkModelShortName = regexp.MustCompile(`^doubao-(seedream|seedance)-[0-9]+\.[0-9]+(-(pro|lite|fast|mini))?$`)

func validateArkModelNames(w http.ResponseWriter, channelType int, names []string) bool {
	if channelType == channel.ChannelTypeArk {
		for _, name := range names {
			if arkModelShortName.MatchString(name) {
				common.ApiError(w, http.StatusBadRequest, "ark_model_version_required")
				return false
			}
		}
	}
	return true
}

// normalizeKeyMode validates the multi-key selection mode: empty keeps the
// default (random) and single-key channels ignore it entirely.
func normalizeKeyMode(w http.ResponseWriter, raw string) (string, bool) {
	switch mode := strings.TrimSpace(raw); mode {
	case "", model.KeyModeRandom, model.KeyModeRoundRobin:
		return mode, true
	default:
		common.ApiError(w, http.StatusBadRequest,
			"key_mode must be one of \"random\", \"round_robin\"")
		return "", false
	}
}

func CreateChannel(w http.ResponseWriter, r *http.Request) {
	var req channelPayload
	if !decodeJSONBody(w, r, &req) {
		return
	}
	channelType := common.DefaultChannelType
	if req.Type != nil && *req.Type != 0 {
		channelType = *req.Type
	}
	if _, ok := relay.SupportedChannelTypes()[channelType]; !ok {
		common.ApiError(w, http.StatusBadRequest,
			fmt.Sprintf("unsupported channel type %d; supported: %s",
				channelType, formatChannelTypes()))
		return
	}
	models := model.SplitList(req.Models)
	if len(models) == 0 {
		common.ApiError(w, http.StatusBadRequest, "models must be a non-empty comma-separated list")
		return
	}
	if !validateArkModelNames(w, channelType, models) {
		return
	}
	group := strings.TrimSpace(req.Group)
	if group == "" {
		group = common.DefaultGroup
	}
	if len(model.SplitList(group)) == 0 {
		common.ApiError(w, http.StatusBadRequest, "invalid group")
		return
	}
	if !validateChannelGroups(w, r, group) {
		return
	}
	baseURL, ok := normalizeBaseURL(w, req.BaseURL)
	if !ok {
		return
	}
	keyMode, ok := normalizeKeyMode(w, req.KeyMode)
	if !ok {
		return
	}
	status := common.ChannelStatusEnabled
	if req.Status != nil && *req.Status != 0 {
		status = *req.Status
	}
	if status != common.ChannelStatusEnabled && status != common.ChannelStatusManuallyDisabled {
		common.ApiError(w, http.StatusBadRequest, "invalid status")
		return
	}
	priority := int64(0)
	if req.Priority != nil {
		priority = *req.Priority
	}
	weight := int64(1)
	if req.Weight != nil {
		weight = *req.Weight
	}
	ch := &model.Channel{
		Name:     strings.TrimSpace(req.Name),
		Type:     channelType,
		Key:      strings.TrimSpace(req.Key),
		KeyMode:  keyMode,
		BaseURL:  baseURL,
		Models:   strings.Join(models, ","),
		Group:    strings.Join(model.SplitList(group), ","),
		Status:   status,
		Priority: priority,
		Weight:   weight,
	}
	applyChannelPresentation(ch, req)
	if req.APIVersion != nil {
		ch.APIVersion = *req.APIVersion
	}
	if req.TaskPluginID != nil {
		ch.TaskPluginID = *req.TaskPluginID
	}
	if req.ModelCapabilities != nil {
		ch.ModelCapabilities = *req.ModelCapabilities
	}
	if req.ModelObservations != nil {
		ch.ModelObservations = *req.ModelObservations
	}
	if err := model.InsertChannel(ch); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, model.ErrTaskPluginConfiguration) || errors.Is(err, model.ErrChannelConfiguration) {
			status = http.StatusBadRequest
		}
		common.ApiError(w, status, err.Error())
		return
	}
	writeChannelResponses(w, []model.Channel{*ch}, true)
}

func ListChannels(w http.ResponseWriter, r *http.Request) {
	channels, err := model.ListChannels()
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeChannelResponses(w, channels, false)
}

func GetChannel(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ch, err := model.GetChannelByID(id)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, "channel not found")
		return
	}
	writeChannelResponses(w, []model.Channel{*ch}, true)
}

type channelUpdateRequest struct {
	ID int64 `json:"id"`
	channelPayload
	BaseURL *string `json:"base_url"`
}

func UpdateChannel(w http.ResponseWriter, r *http.Request) {
	var req channelUpdateRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	if req.ID <= 0 {
		common.ApiError(w, http.StatusBadRequest, "channel id is required")
		return
	}
	ch, err := model.GetChannelByID(req.ID)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, "channel not found")
		return
	}
	applyChannelPresentation(ch, req.channelPayload)
	if req.Type != nil && *req.Type != ch.Type || req.BaseURL != nil && *req.BaseURL != ch.BaseURL {
		ch.ModelCapabilities = nil
		ch.ModelObservations = nil
	}
	if req.ModelCapabilities != nil {
		ch.ModelCapabilities = *req.ModelCapabilities
	}
	if req.ModelObservations != nil {
		ch.ModelObservations = *req.ModelObservations
	}
	if req.APIVersion != nil {
		ch.APIVersion = *req.APIVersion
	}
	if req.TaskPluginID != nil {
		ch.TaskPluginID = *req.TaskPluginID
	}
	if req.Type != nil && *req.Type != 0 {
		if _, ok := relay.SupportedChannelTypes()[*req.Type]; !ok {
			common.ApiError(w, http.StatusBadRequest, "unsupported channel type")
			return
		}
		if ch.Type != *req.Type && req.APIVersion == nil {
			ch.APIVersion = ""
		}
		ch.Type = *req.Type
	}
	if req.Name != "" {
		ch.Name = strings.TrimSpace(req.Name)
	}
	if req.Key != "" {
		ch.Key = strings.TrimSpace(req.Key)
		// fresh keys: drop stale per-key disable states
		ch.MultiKeyStatus = ""
	}
	if req.KeyMode != "" {
		keyMode, ok := normalizeKeyMode(w, req.KeyMode)
		if !ok {
			return
		}
		ch.KeyMode = keyMode
	}
	if req.BaseURL != nil {
		baseURL, ok := normalizeBaseURL(w, *req.BaseURL)
		if !ok {
			return
		}
		ch.BaseURL = baseURL
	}
	if req.Models != "" {
		models := model.SplitList(req.Models)
		if len(models) == 0 {
			common.ApiError(w, http.StatusBadRequest, "models must be a non-empty comma-separated list")
			return
		}
		ch.Models = strings.Join(models, ",")
	}
	if (req.Models != "" || req.Type != nil && *req.Type != 0) && !validateArkModelNames(w, ch.Type, model.SplitList(ch.Models)) {
		return
	}
	if req.Group != "" {
		if req.Group != ch.Group && !validateChannelGroups(w, r, req.Group) {
			return
		}
		groups := model.SplitList(req.Group)
		if len(groups) == 0 {
			common.ApiError(w, http.StatusBadRequest, "invalid group")
			return
		}
		ch.Group = strings.Join(groups, ",")
	}
	if req.Status != nil && *req.Status != 0 {
		if *req.Status != common.ChannelStatusEnabled && *req.Status != common.ChannelStatusManuallyDisabled {
			common.ApiError(w, http.StatusBadRequest, "invalid status")
			return
		}
		ch.Status = *req.Status
	}
	if req.Priority != nil {
		ch.Priority = *req.Priority
	}
	if req.Weight != nil {
		ch.Weight = *req.Weight
	}
	if err := model.UpdateChannel(ch); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, model.ErrTaskPluginConfiguration) || errors.Is(err, model.ErrChannelConfiguration) {
			status = http.StatusBadRequest
		}
		if errors.Is(err, model.ErrTaskPluginChannelBusy) || errors.Is(err, model.ErrLocalResourceUnavailable) {
			status = http.StatusConflict
		}
		common.ApiError(w, status, err.Error())
		return
	}
	writeChannelResponses(w, []model.Channel{*ch}, true)
}

func validateChannelGroups(w http.ResponseWriter, r *http.Request, raw string) bool {
	if len(raw) > 256 {
		common.ApiError(w, 400, "channel groups exceed 256 bytes")
		return false
	}
	catalog, err := model.ReadServiceGroupCatalog(r.Context())
	if err != nil {
		common.ApiError(w, 500, "service group configuration unavailable")
		return false
	}
	for _, id := range model.SplitList(raw) {
		if _, ok := catalog.GroupRatios[id]; !ok || id == "auto" {
			common.ApiError(w, 400, "channel group is not configured: "+id)
			return false
		}
		for _, group := range catalog.Groups {
			if group.GroupID == id && !group.Enabled {
				common.ApiError(w, 400, "channel group is disabled: "+id)
				return false
			}
		}
	}
	return true
}

func DeleteChannel(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	if err := model.DeleteChannel(id); err != nil {
		if errors.Is(err, model.ErrTaskPluginChannelBusy) {
			common.ApiError(w, http.StatusConflict, err.Error())
			return
		}
		if err == model.ErrChannelNotFound {
			common.ApiError(w, http.StatusNotFound, "channel not found")
			return
		}
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	common.ApiSuccess(w, nil)
}

type channelTestResult struct {
	ImageData     string                           `json:"image_data,omitempty"`
	PreviewStatus string                           `json:"preview_status,omitempty"`
	Protocol      string                           `json:"protocol,omitempty"`
	Diagnostic    *service.ChannelModelsDiagnostic `json:"diagnostic,omitempty"`
	ImageURL      string                           `json:"image_url,omitempty"`
	Code          string                           `json:"code,omitempty"`
	Scope         string                           `json:"scope"`
	OK            bool                             `json:"ok"`
	Model         string                           `json:"model"`
	ElapsedMs     int64                            `json:"elapsed_ms"`
	Message       string                           `json:"message"`
	Status        int                              `json:"status"`
}

func TestChannel(w http.ResponseWriter, r *http.Request) {
	protocol := r.URL.Query().Get("protocol")
	if protocol != "" && r.URL.Query().Get("mode") != "" {
		common.ApiError(w, 400, "choose either a native media probe or an explicit protocol")
		return
	}
	switch protocol {
	case "", "OpenAI", "Anthropic", "Gemini", "Responses", "VideoTasks", "ImageModels":
	default:
		common.ApiError(w, 400, "unsupported channel probe protocol")
		return
	}
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ch, err := model.GetChannelByID(id)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, "channel not found")
		return
	}
	if ch.Type == channel.ChannelTypeTaskPlugin {
		if r.URL.Query().Get("mode") != "" || protocol != "" {
			common.ApiError(w, http.StatusBadRequest, "unsupported channel probe mode")
			return
		}
		_, err := relay.LoadTaskPlugin(r.Context(), ch.TaskPluginID, false)
		if err != nil {
			common.ApiError(w, http.StatusBadRequest, err.Error())
			return
		}
		common.ApiSuccess(w, channelTestResult{OK: true, Scope: "local", Status: ch.Status, Message: "Plugin validated locally; no upstream task was submitted"})
		return
	}
	if _, err := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion}); err != nil {
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	available := model.SplitList(ch.Models)
	if len(available) == 0 {
		common.ApiError(w, http.StatusBadRequest, "channel has no models")
		return
	}
	modelName := r.URL.Query().Get("model")
	if modelName == "" {
		modelName = available[0]
	} else if !modelInList(modelName, available) {
		common.ApiError(w, http.StatusBadRequest, "model does not belong to this channel")
		return
	}
	var res service.ProbeResult
	switch mode := r.URL.Query().Get("mode"); mode {
	case "":
		res = service.ProbeChannelProtocol(r.Context(), ch, modelName, protocol)
	case "image":
		if ch.Type != channel.ChannelTypeArk && ch.Type != channel.ChannelTypeOpenAI {
			common.ApiError(w, http.StatusBadRequest, "image probe requires an Ark or OpenAI-compatible channel")
			return
		}
		res = service.ProbeChannelImage(r.Context(), ch, modelName)
	default:
		common.ApiError(w, http.StatusBadRequest, "unsupported channel probe mode")
		return
	}
	status := ch.Status
	protocol = resolvedChannelProbeProtocol(ch, protocol, r.URL.Query().Get("mode"), res.Scope)
	// Manual diagnostics never change channel or credential availability.
	// Automatic health checks own their existing recovery transitions.
	if err := model.RecordChannelProtocolProbe(r.Context(), ch, model.ChannelProtocolProbe{Model: modelName, Protocol: protocol, Scope: res.Scope, Code: res.Code, OK: res.OK, HTTPStatus: res.HTTPStatus, ElapsedMS: res.ElapsedMs, KeyIndex: &res.KeyIdx}); err != nil {
		common.ApiError(w, 409, "probe finished but its connection changed or the result could not be saved")
		return
	}
	common.ApiSuccess(w, channelTestResult{
		ImageData:     res.ImageData,
		PreviewStatus: res.PreviewStatus,
		Protocol:      protocol,
		Diagnostic:    res.Diagnostic,
		ImageURL:      res.ImageURL,
		Code:          res.Code,
		Scope:         res.Scope,
		OK:            res.OK,
		Model:         modelName,
		ElapsedMs:     res.ElapsedMs,
		Message:       res.Message,
		Status:        status,
	})
}

func resolvedChannelProbeProtocol(ch *model.Channel, requested, mode, scope string) string {
	if scope == "catalog" && ch.Type == channel.ChannelTypeArk {
		return "ArkCatalog"
	}
	if scope == "catalog" && ch.Type == channel.ChannelTypeOpenAI {
		return "OpenAIModels"
	}
	if requested == "VideoTasks" && scope == "video_api" {
		return "ArkVideoTasks"
	}
	if requested != "" {
		return requested
	}
	if mode == "image" {
		return "Images"
	}
	switch scope {
	case "catalog":
		return "ArkCatalog"
	case "video_api":
		return "ArkVideoTasks"
	}
	switch ch.Type {
	case channel.ChannelTypeClaude:
		return "Anthropic"
	case channel.ChannelTypeGemini:
		return "Gemini"
	case channel.ChannelTypeVertex:
		return "Gemini"
	case channel.ChannelTypeAWS:
		return "Bedrock"
	default:
		return "OpenAI"
	}
}

func modelInList(name string, models []string) bool {
	for _, m := range models {
		if m == name {
			return true
		}
	}
	return false
}

// GetChannelUpstreamUsage fetches per-key usage and balance from the upstream
// new-api instance and returns a reconciliation view against the local
// Channel.UsedQuota. Admin-only.
func GetChannelUpstreamUsage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ch, err := model.GetChannelByID(id)
	if err != nil {
		common.ApiError(w, http.StatusNotFound, "channel not found")
		return
	}
	result, err := service.FetchUpstreamTokenUsage(r.Context(), ch)
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	common.ApiSuccess(w, result)
}

// formatChannelTypes renders the supported channel types for API messages
// (sorted by type id for a stable surface).
func formatChannelTypes() string {
	types := relay.SupportedChannelTypes()
	ids := make([]int, 0, len(types))
	for id := range types {
		ids = append(ids, id)
	}
	sort.Ints(ids)
	parts := make([]string, 0, len(ids))
	for _, id := range ids {
		parts = append(parts, fmt.Sprintf("%d (%s)", id, types[id]))
	}
	return strings.Join(parts, ", ")
}

func normalizeBaseURL(w http.ResponseWriter, raw string) (string, bool) {
	base := strings.TrimRight(strings.TrimSpace(raw), "/")
	if base != "" && !strings.HasPrefix(base, "http://") && !strings.HasPrefix(base, "https://") {
		common.ApiError(w, http.StatusBadRequest, "base_url must start with http:// or https://")
		return "", false
	}
	return base, true
}

func maskedChannel(c *model.Channel) map[string]any {
	return map[string]any{
		"id":                  c.ID,
		"local_resources":     c.LocalResources,
		"task_plugin_id":      c.TaskPluginID,
		"name":                c.Name,
		"category":            c.Category,
		"vendor":              c.Vendor,
		"external_channel_id": c.ExternalChannelID,
		"endpoint_code":       c.EndpointCode,
		"traffic_policy":      c.TrafficPolicy,
		"supported_protocols": c.SupportedProtocols,
		"billing_policy":      c.BillingPolicy,
		"type":                c.Type,
		"key":                 common.MaskKey(c.Key),
		"key_mode":            c.KeyMode,
		"key_count":           len(c.Keys()),
		"multi_key_status":    c.KeyStatuses(),
		"base_url":            c.BaseURL,
		"api_version":         c.APIVersion,
		"models":              c.Models,
		"model_capabilities":  c.ModelCapabilities,
		"model_observations":  c.ModelObservations,
		"group":               c.Group,
		"status":              c.Status,
		"priority":            c.Priority,
		"weight":              c.Weight,
		"response_time":       c.ResponseTime,
		"protocol_probes":     c.ProtocolProbes,
		"used_quota":          c.UsedQuota, "used_quota_nano": common.QuotaMoney(c.UsedQuota, c.UsedQuotaRemainderNano).String(),
		"created_at": c.CreatedAt,
	}
}

func applyChannelPresentation(ch *model.Channel, req channelPayload) {
	if req.ExternalChannelID != nil {
		ch.ExternalChannelID = *req.ExternalChannelID
	}
	if req.EndpointCode != nil {
		ch.EndpointCode = *req.EndpointCode
	}
	if req.TrafficPolicy != nil {
		ch.TrafficPolicy = *req.TrafficPolicy
	}
	if req.Category != nil {
		ch.Category = *req.Category
	}
	if req.Vendor != nil {
		ch.Vendor = *req.Vendor
	}
	if req.SupportedProtocols != nil {
		ch.SupportedProtocols = *req.SupportedProtocols
	}
	if req.BillingPolicy != nil {
		ch.BillingPolicy = *req.BillingPolicy
	}
}
