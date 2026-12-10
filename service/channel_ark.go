package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/channel/ark"
	"starhub/relay/dto"
)

func probeArkCatalog(ctx context.Context, ch *model.Channel, name, key string, keyIdx int) (ProbeResult, string) {
	start := time.Now()
	result := ProbeResult{Scope: "catalog", KeyIdx: keyIdx}
	catalog, err := FetchArkChannelModelCatalog(ctx, ch.BaseURL, key, "bearer")
	result.ElapsedMs = time.Since(start).Milliseconds()
	if err != nil {
		result.Code = "upstream_models_failed"
		var failure *ChannelModelsError
		if errors.As(err, &failure) {
			result.Code = failure.Code
			result.Diagnostic = failure.Diagnostic
			if failure.Diagnostic != nil {
				result.HTTPStatus = failure.Diagnostic.UpstreamStatus
			}
		}
		result.Message = "Catalog request failed; inference was not tested"
		return result, ""
	}
	for _, entry := range catalog {
		if entry.ID == name {
			result.OK, result.HTTPStatus = true, http.StatusOK
			result.Message = "Model catalog accessible; inference was not tested"
			if entry.Domain == "VideoGeneration" || ark.IsVideoModel(name) {
				result.Code = "ark_video_catalog_only"
				result.Message = "Video catalog accessible; generation was not tested. Submit a video task explicitly"
				return result, "VideoGeneration"
			}
			return result, entry.Domain
		}
	}
	result.Code = "upstream_model_not_found"
	result.Message = "Model ID not in catalog; use an exact version ID. Endpoint IDs require an explicit inference test"
	return result, ""
}

// ProbeChannelImage sends one explicitly requested generation; automatic checks never call it.
func ProbeChannelImage(ctx context.Context, ch *model.Channel, name string) (result ProbeResult) {
	result.Scope = "image"
	publicModel := name
	if ch.Type != channel.ChannelTypeArk && ch.Type != channel.ChannelTypeOpenAI {
		result.Message = "image_probe_unsupported"
		return
	}
	copy := *ch
	ch = &copy
	if ch.ID > 0 && model.DB != nil {
		if err := model.PrepareResourceEntryProbe(ctx, ch, name); err != nil {
			result.Scope, result.Code, result.Message = "protected_skip", "probe_context_changed", "resource probe context changed"
			return
		}
	}
	if ch.RuntimeModel != "" {
		name = ch.RuntimeModel
	}
	if domain := channelMediaKind(ch, publicModel, name); domain != "" && domain != "ImageGeneration" {
		result.Scope, result.Code, result.Message = "local", "image_probe_model_not_supported", "Selected model does not support an image generation probe"
		return
	}
	key, keyIdx := ch.SelectKey()
	result.KeyIdx = keyIdx
	if key == "" {
		result.Message = "models_key_required"
		return
	}
	adaptor, err := relay.GetChatAdaptor(ch.Type)
	if err != nil {
		result.Message = "image_probe_unsupported"
		return
	}
	endpoint, err := relay.ModeEndpoint(adaptor, ch.BaseURL, name, channel.RelayModeImageGeneration)
	if err != nil {
		result.Message = "image_probe_unsupported"
		return
	}
	size := "2048x2048"
	if ch.Type == channel.ChannelTypeOpenAI && !strings.HasPrefix(name, "doubao-seedream-") && !strings.HasPrefix(name, "seedream-") {
		size = "1024x1024"
	}
	params := map[string]any{"model": name, "prompt": "A blue circle on a white background", "size": size, "n": 1}
	if ch.Type == channel.ChannelTypeArk || strings.HasPrefix(name, "dall-e-") {
		params["response_format"] = "url"
	}
	body, _ := json.Marshal(params)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		result.Message = "invalid_image_probe_url"
		return
	}
	req.Header.Set("Content-Type", "application/json")
	_ = adaptor.PrepareRequest(req, key, body)
	var images int64
	if ch.ID > 0 {
		entry, err := model.StartChannelImageProbe(ch, publicModel)
		if err != nil {
			result.Code, result.Message = "image_probe_usage_unavailable", "Local usage could not be recorded; no image test was sent"
			return
		}
		defer func() {
			state := "uncertain"
			if result.OK {
				state = "succeeded"
			} else if result.Code == "image_probe_upstream_failed" || (result.HTTPStatus >= 400 && result.HTTPStatus < 500) {
				state = "failed"
			}
			if err := model.CompleteChannelImageProbe(entry.ID, state, images, result.ImageURL, result.ElapsedMs, result.PreviewStatus); err != nil {
				result.Code, result.Message = "image_probe_usage_unavailable", "Image test finished; local usage confirmation failed"
			}
		}()
	}
	start := time.Now()
	defer func() { result.ElapsedMs = time.Since(start).Milliseconds() }()
	client := &http.Client{Timeout: 90 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		result.Code = "image_probe_result_uncertain"
		result.Message = "Image test request failed; upstream execution may be uncertain"
		return
	}
	defer resp.Body.Close()
	result.HTTPStatus = resp.StatusCode
	if resp.StatusCode != http.StatusOK {
		result.Code = "image_probe_result_uncertain"
		if resp.StatusCode >= 400 && resp.StatusCode < 500 {
			result.Code = "image_probe_upstream_failed"
		}
		result.Message = "Upstream image generation failed"
		return
	}
	const maxBytes = imageProbeResponseLimit
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil || len(data) > maxBytes {
		result.Code, result.Message, result.PreviewStatus = "image_probe_result_uncertain", "Image response incomplete or above the response limit; upstream may have charged", "response_limit"
		return
	}
	if dto.ParseProviderErrorBody(data) != nil {
		result.Code, result.Message = "image_probe_upstream_failed", "Upstream rejected image generation"
		return
	}
	images, err = parseImageProbeResponse(data, key, &result)
	result.OK = err == nil
	result.Message = "Image generation returned no valid image"
	if result.OK {
		result.Message = "Image generated successfully"
		if result.ImageURL == "" && result.ImageData == "" {
			result.Message = "Image generated; no usable preview URL was returned"
		}
	} else {
		result.Code = "image_probe_result_uncertain"
		result.ImageURL = ""
	}
	return
}

// ImageProbeURL limits stored and returned previews to ordinary web URLs.
func ImageProbeURL(raw string) string {
	if len(raw) > 8192 {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil {
		return ""
	}
	return raw
}
