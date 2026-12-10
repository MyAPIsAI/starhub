package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/channel/ark"
	"starhub/relay/channel/openai"
	"starhub/relay/dto"
)

var channelVideoClient = &http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

var videoProbeTaskID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)

// Compatible gateways do not all expose a read-only video task list.
// Catalog access must not be reported as a successful generation test.
func probeOpenAIMediaCatalog(ctx context.Context, ch *model.Channel, name, key string, index int, video bool) ProbeResult {
	start := time.Now()
	result := ProbeResult{Scope: "catalog", KeyIdx: index, Message: "Video catalog check; generation was not tested"}
	catalog, err := FetchChannelModelCatalogWithAuth(ctx, ch.BaseURL, key, "bearer")
	result.ElapsedMs = time.Since(start).Milliseconds()
	if err != nil {
		result.Code = "upstream_models_failed"
		var failure *ChannelModelsError
		if errors.As(err, &failure) {
			result.Code, result.Diagnostic = failure.Code, failure.Diagnostic
			if failure.Diagnostic != nil {
				result.HTTPStatus = failure.Diagnostic.UpstreamStatus
			}
		}
		return result
	}
	result.HTTPStatus = http.StatusOK
	for _, entry := range catalog {
		if entry.ID == name {
			result.OK, result.Code = true, "video_model_catalog_only"
			if !video {
				result.Code = "image_model_catalog_only"
				result.Message = "Image model catalog accessible; generation was not tested"
			}
			return result
		}
	}
	result.Code = "upstream_model_not_found"
	return result
}

// gatewayVideoProbeAdaptor reads the gateway task view in addition to OpenAI's view.
type gatewayVideoProbeAdaptor struct{ openai.VideoTaskAdaptor }

func (gatewayVideoProbeAdaptor) SubmitURL(base string) string {
	return strings.TrimSuffix((openai.VideoTaskAdaptor{}).SubmitURL(base), "/videos") + "/video/generations"
}
func (a gatewayVideoProbeAdaptor) FetchURL(base, id string) string {
	return a.SubmitURL(base) + "/" + url.PathEscape(id)
}
func (a gatewayVideoProbeAdaptor) ParseTaskResult(status int, body []byte) (*dto.TaskResult, error) {
	normalized, err := normalizeVideoProbeResponse(body, true)
	if err != nil {
		return nil, err
	}
	result, err := a.VideoTaskAdaptor.ParseTaskResult(status, normalized)
	if err != nil {
		return nil, err
	}
	var view dto.TaskView
	if json.Unmarshal(body, &view) != nil || !validGatewayVideoStatus(view.Status) {
		return nil, errors.New("invalid video task result")
	}
	result.Outputs, result.FailReason = view.Outputs, view.FailReason
	if len(result.Outputs) == 0 && view.VideoURL != "" {
		result.Outputs = []string{view.VideoURL}
	}
	return result, nil
}

func validGatewayVideoStatus(status string) bool {
	switch status {
	case "submitted", "in_progress", "succeeded", "failed", "cancelled":
		return true
	}
	return false
}

func channelVideoProbeAdaptor(ch *model.Channel, name, protocol string) (channel.TaskAdaptor, string, error) {
	switch ch.Type {
	case channel.ChannelTypeArk:
		if protocol != "" && protocol != "ArkVideoTasks" {
			break
		}
		if _, err := NormalizeArkModelsBaseURL(ch.BaseURL); err != nil {
			break
		}
		return ark.VideoTaskAdaptor{}, "ArkVideoTasks", nil
	case channel.ChannelTypeOpenAI:
		if _, err := NormalizeChannelModelsBaseURL(ch.BaseURL); err != nil {
			break
		}
		if protocol == "" {
			protocol = "VideoTasks"
			if name == "sora" || strings.HasPrefix(name, "sora-") {
				protocol = "OpenAIVideos"
			}
		}
		if protocol == "VideoTasks" {
			return gatewayVideoProbeAdaptor{}, protocol, nil
		}
		if protocol == "OpenAIVideos" {
			return openAIVideoProbeAdaptor{}, protocol, nil
		}
	}
	return nil, "", errors.New("video_probe_invalid_request")
}

// probeArkVideoAPI checks read-only task access without requiring the model catalog.
func probeArkVideoAPI(ctx context.Context, ch *model.Channel, key string, index int) ProbeResult {
	start := time.Now()
	result := ProbeResult{Scope: "video_api", KeyIdx: index, Code: "upstream_video_failed"}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ark.APIBaseURL(ch.BaseURL)+"/contents/generations/tasks?page_size=1", nil)
	if err != nil {
		return result
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(key))
	req.Header.Set("Accept", "application/json")
	resp, err := channelVideoClient.Do(req)
	result.ElapsedMs = time.Since(start).Milliseconds()
	if err != nil {
		result.Code = "upstream_video_network_error"
		return result
	}
	defer resp.Body.Close()
	result.HTTPStatus = resp.StatusCode
	if resp.StatusCode != http.StatusOK {
		failure := channelUpstreamError(resp, req, key)
		result.Code = strings.Replace(failure.Code, "upstream_models_", "upstream_video_", 1)
		result.Diagnostic = failure.Diagnostic
		return result
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	var envelope struct {
		Items *[]json.RawMessage `json:"items"`
		Total *int               `json:"total"`
	}
	if err != nil || len(body) > 1<<20 || json.Unmarshal(body, &envelope) != nil || envelope.Items == nil || envelope.Total == nil || *envelope.Total < 0 {
		result.Code = "upstream_video_invalid_response"
		return result
	}
	result.OK, result.Code, result.Message = true, "ark_video_api_accessible", "Video task API accessible; generation was not tested"
	return result
}

// SubmitChannelVideoProbe sends one small, explicitly requested admin generation.
func SubmitChannelVideoProbe(ctx context.Context, ch *model.Channel, userID int64, requestID, name, prompt string, protocols ...string) (*model.Task, error) {
	copy := *ch
	ch = &copy
	if err := model.PrepareResourceEntryProbe(ctx, ch, name); err != nil {
		return nil, errors.New("video_probe_channel_changed")
	}
	if (ch.Type != channel.ChannelTypeArk && ch.Type != channel.ChannelTypeOpenAI) || (!IsChannelVideoModel(ch, name) && !(ch.Type == channel.ChannelTypeArk && ch.ModelCapabilities[name] == "" && strings.HasPrefix(name, "ep-"))) {
		return nil, errors.New("video_probe_model_not_supported")
	}
	protocol := ""
	if len(protocols) > 0 {
		protocol = protocols[0]
	}
	upstreamModel := name
	if ch.RuntimeModel != "" {
		upstreamModel = ch.RuntimeModel
	}
	adaptor, protocol, err := channelVideoProbeAdaptor(ch, upstreamModel, protocol)
	if err != nil {
		return nil, err
	}
	key, index := ch.SelectKey()
	if key == "" {
		return nil, errors.New("models_key_required")
	}
	size := "480p"
	if ch.Type == channel.ChannelTypeOpenAI {
		size = "1280x720"
	}
	raw, _ := json.Marshal(map[string]any{"model": upstreamModel, "prompt": prompt, "seconds": 4, "size": size, "n": 1})
	var parsed dto.TaskRequest
	if adaptor.ValidateRequestAndSetAction(raw, &parsed) != nil {
		return nil, errors.New("video_probe_invalid_request")
	}
	body, err := adaptor.ConvertSubmitRequest(&parsed)
	if err != nil {
		return nil, errors.New("video_probe_invalid_request")
	}
	parsed.Model = name
	meta, _ := json.Marshal(struct {
		dto.TaskRequest
		Probe map[string]any `json:"_probe"`
	}{parsed, map[string]any{"version": 1, "upstream_model": upstreamModel, "context": ch.RuntimeProbeContext}})
	task := &model.Task{Platform: model.ArkVideoProbePlatform, Protocol: protocol, ChannelID: ch.ID, UserID: userID, KeyIndex: max(index, 0), Model: name, RequestedModel: name, Status: model.TaskStatusSubmitting, Action: dto.TaskActionVideo, RequestMeta: string(meta), QuotaReservationID: requestID}
	task, created, err := model.ReserveVideoProbe(task, ch)
	if err != nil || !created {
		return task, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, adaptor.SubmitURL(ch.BaseURL), bytes.NewReader(body))
	if err != nil {
		return task, errors.New("video_probe_invalid_request")
	}
	_ = adaptor.PrepareRequest(req, key, body)
	req.Header.Set("Content-Type", "application/json")
	resp, err := channelVideoClient.Do(req)
	reason := "video_probe_submission_uncertain"
	if err == nil {
		defer resp.Body.Close()
		if resp.StatusCode >= 400 && resp.StatusCode < 500 {
			failure := channelUpstreamError(resp, req, key)
			reason = strings.Replace(failure.Code, "upstream_models_", "upstream_video_", 1)
		} else if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			payload, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
			id, parseErr := adaptor.ParseSubmitResponse(resp.StatusCode, payload)
			if parseErr == nil && videoProbeTaskID.MatchString(id) {
				if err := model.CompleteTaskSubmission(task.ID, id); err != nil {
					return task, errors.New("video_probe_submission_uncertain")
				}
				return model.GetTaskByID(task.ID)
			}
		}
	}
	status, failureMeta := dto.TaskStatusFailed, ""
	if reason == "video_probe_submission_uncertain" {
		status, failureMeta = model.TaskStatusSubmitting, `{"probe_poll":{"paused":true}}`
	}
	if err := model.UpdateVideoProbe(task.ID, status, reason, failureMeta); err != nil {
		return task, err
	}
	return model.GetTaskByID(task.ID)
}

// PollChannelVideoProbe is shared by the admin UI and durable background worker.
func PollChannelVideoProbe(ctx context.Context, task *model.Task, manual ...bool) (*model.Task, error) {
	if task.Platform != model.ArkVideoProbePlatform {
		return nil, errors.New("video_probe_not_found")
	}
	if dto.IsTerminalTaskStatus(task.Status) {
		return task, nil
	}
	// Rotate paused admin probes as well so they cannot starve the polling batch.
	if err := model.TouchTaskPoll(task.ID); err != nil {
		return task, err
	}
	poll := model.VideoProbePollingState(task)
	if (len(manual) == 0 || !manual[0]) && (poll.Paused || poll.RetryAt > time.Now().Unix()) {
		return task, nil
	}
	pollFailure := func(code string) (*model.Task, error) {
		if err := model.RecordVideoProbePollError(task.ID, code); err != nil {
			return task, err
		}
		return model.GetTaskByID(task.ID)
	}
	if task.TaskID == "" {
		if time.Since(time.Unix(task.SubmitTime, 0)) > PluginSubmissionTimeout {
			if err := model.UpdateVideoProbe(task.ID, model.TaskStatusSubmitting, "video_probe_submission_uncertain", `{"probe_poll":{"paused":true}}`); err != nil {
				return task, err
			}
			return model.GetTaskByID(task.ID)
		}
		return task, nil
	}
	ch, err := model.GetChannelByID(task.ChannelID)
	if err != nil {
		return task, errors.New("video_probe_channel_unavailable")
	}
	keys := ch.Keys()
	if task.KeyIndex < 0 || task.KeyIndex >= len(keys) {
		return task, errors.New("models_key_required")
	}
	adaptor, _, err := channelVideoProbeAdaptor(ch, task.Model, task.Protocol)
	if err != nil {
		return task, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, adaptor.FetchURL(ch.BaseURL, task.TaskID), nil)
	if err != nil {
		return task, err
	}
	_ = adaptor.PrepareRequest(req, keys[task.KeyIndex], nil)
	resp, err := channelVideoClient.Do(req)
	if err != nil {
		return pollFailure("upstream_video_network_error")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
			if err := model.UpdateVideoProbe(task.ID, dto.TaskStatusFailed, "video_probe_result_expired", ""); err != nil {
				return task, err
			}
			return model.GetTaskByID(task.ID)
		}
		failure := channelUpstreamError(resp, req, keys[task.KeyIndex])
		return pollFailure(strings.Replace(failure.Code, "upstream_models_", "upstream_video_", 1))
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if err != nil || len(body) > 1<<20 {
		return pollFailure("upstream_video_invalid_response")
	}
	result, err := adaptor.ParseTaskResult(resp.StatusCode, body)
	if err != nil {
		return pollFailure("upstream_video_invalid_response")
	}
	for _, output := range result.Outputs {
		if ImageProbeURL(output) == "" || strings.Contains(output, keys[task.KeyIndex]) {
			return pollFailure("upstream_video_invalid_response")
		}
	}
	if strings.Contains(result.FailReason, keys[task.KeyIndex]) {
		return pollFailure("upstream_video_invalid_response")
	}
	encoded, _ := json.Marshal(result)
	if err := model.UpdateVideoProbe(task.ID, result.Status, result.FailReason, string(encoded)); err != nil {
		return task, err
	}
	return model.GetTaskByID(task.ID)
}
