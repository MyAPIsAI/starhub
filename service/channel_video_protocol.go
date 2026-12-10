package service

import (
	"encoding/json"
	"errors"
	"strconv"

	"starhub/relay/channel/openai"
	"starhub/relay/dto"
)

// Keep admin protocol conversion isolated from customer task billing.
type openAIVideoProbeAdaptor struct{ openai.VideoTaskAdaptor }

func (openAIVideoProbeAdaptor) ConvertSubmitRequest(req *dto.TaskRequest) ([]byte, error) {
	return json.Marshal(map[string]any{"model": req.Model, "prompt": req.Prompt, "seconds": strconv.Itoa(req.Seconds), "size": req.Size})
}

func (a openAIVideoProbeAdaptor) ParseTaskResult(status int, body []byte) (*dto.TaskResult, error) {
	normalized, err := normalizeVideoProbeResponse(body, false)
	if err != nil {
		return nil, err
	}
	return a.VideoTaskAdaptor.ParseTaskResult(status, normalized)
}

func normalizeVideoProbeResponse(body []byte, gateway bool) ([]byte, error) {
	var fields map[string]json.RawMessage
	if json.Unmarshal(body, &fields) != nil || fields == nil {
		return nil, errors.New("invalid video response")
	}
	var status string
	if json.Unmarshal(fields["status"], &status) != nil {
		return nil, errors.New("missing video status")
	}
	valid := validGatewayVideoStatus(status)
	if !gateway {
		switch status {
		case "queued", "pending", "in_progress", "processing", "completed", "succeeded", "failed", "error", "cancelled", "canceled":
			valid = true
		default:
			valid = false
		}
	}
	if !valid {
		return nil, errors.New("invalid video status")
	}
	if raw, ok := fields["seconds"]; ok && string(raw) != "null" {
		var seconds int
		if json.Unmarshal(raw, &seconds) != nil {
			var value string
			if json.Unmarshal(raw, &value) != nil {
				return nil, errors.New("invalid video duration")
			}
			parsed, err := strconv.ParseInt(value, 10, 32)
			if err != nil {
				return nil, errors.New("invalid video duration")
			}
			seconds = int(parsed)
		}
		if seconds <= 0 || seconds > dto.MaxTaskSeconds {
			return nil, errors.New("invalid video duration")
		}
		fields["seconds"], _ = json.Marshal(seconds)
	}
	return json.Marshal(fields)
}
