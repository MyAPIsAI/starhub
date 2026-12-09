package relay

import (
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strconv"

	"starhub/pkg/taskpricing"
	"starhub/relay/dto"
)

// VideoSpecFacts uses only normalized fields that are also sent to the provider.
func VideoSpecFacts(request *dto.TaskRequest) (map[string]string, error) {
	facts := map[string]string{"video_input": "none", "input_images": "0"}
	resolution := map[string]string{
		"480p": "480p", "720p": "720p", "1080p": "1080p", "4k": "4k",
		"1280x720": "720p", "720x1280": "720p", "1920x1080": "1080p", "1080x1920": "1080p",
		"3840x2160": "4k", "2160x3840": "4k", "640x640": "480p", "960x960": "720p", "1440x1440": "1080p",
	}[request.Size]
	if raw, exists := request.Extra["resolution"]; exists {
		var declared string
		if json.Unmarshal(raw, &declared) != nil || !slices.Contains(taskpricing.Resolutions, declared) || (resolution != "" && resolution != declared) {
			return nil, errors.New("invalid or conflicting canonical video resolution")
		}
		resolution = declared
	}
	if resolution != "" {
		facts["resolution"] = resolution
	}
	if raw, exists := request.Extra["content"]; exists {
		var content []struct {
			Type  string `json:"type"`
			Role  string `json:"role"`
			Image *struct {
				URL string `json:"url"`
			} `json:"image_url"`
			Video *struct {
				URL string `json:"url"`
			} `json:"video_url"`
			Audio *struct {
				URL string `json:"url"`
			} `json:"audio_url"`
		}
		if json.Unmarshal(raw, &content) != nil || len(content) < 1 || len(content) > 64 {
			return nil, errors.New("invalid reference content for video billing")
		}
		images := 0
		for _, item := range content {
			var media string
			switch item.Type {
			case "text":
				continue
			case "image_url":
				if item.Image != nil {
					media = item.Image.URL
				}
				images++
			case "video_url":
				if item.Video != nil {
					media = item.Video.URL
				}
				facts["video_input"] = "video"
			case "audio_url":
				if item.Audio != nil {
					media = item.Audio.URL
				}
			default:
				return nil, errors.New("unknown video reference type")
			}
			parsed, err := url.Parse(media)
			if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
				return nil, errors.New("video references need HTTP or HTTPS media URLs")
			}
		}
		facts["input_images"] = strconv.Itoa(images)
	}
	return facts, nil
}

// ValidateVideoProviderSpec prevents adapters from silently discarding a priced input.
func ValidateVideoProviderSpec(pd *PriceData, request *dto.TaskRequest, body []byte) error {
	if pd.TaskPolicy == nil || pd.TaskPolicy.Schema != 2 {
		return nil
	}
	want, err := VideoSpecFacts(request)
	if err != nil {
		return err
	}
	var fields struct {
		Size       string                     `json:"size"`
		Resolution json.RawMessage            `json:"resolution"`
		Content    json.RawMessage            `json:"content"`
		Extra      map[string]json.RawMessage `json:"extra"`
	}
	if json.Unmarshal(body, &fields) != nil {
		return errors.New("provider video body does not expose a supported spec")
	}
	var rawFields map[string]json.RawMessage
	if json.Unmarshal(body, &rawFields) != nil || rawFields == nil {
		return errors.New("provider video body must be a supported JSON object")
	}
	for name := range rawFields {
		if !slices.Contains([]string{"model", "prompt", "seconds", "duration", "size", "n", "content", "resolution", "ratio", "generate_audio", "seed", "watermark", "camera_fixed", "return_last_frame", "extra"}, name) {
			return errors.New("provider video body contains fields outside the matrix input contract")
		}
	}
	if fields.Extra == nil {
		fields.Extra = map[string]json.RawMessage{}
	}
	for name := range fields.Extra {
		if !slices.Contains([]string{"content", "resolution", "ratio", "generate_audio", "seed", "watermark", "camera_fixed", "return_last_frame", "duration"}, name) {
			return errors.New("provider extra fields are outside the matrix input contract")
		}
	}
	for key, raw := range map[string]json.RawMessage{"resolution": fields.Resolution, "content": fields.Content} {
		if len(raw) > 0 {
			if _, exists := fields.Extra[key]; exists {
				return errors.New("duplicate provider video spec")
			}
			fields.Extra[key] = raw
		}
	}
	got, err := VideoSpecFacts(&dto.TaskRequest{Size: fields.Size, Extra: fields.Extra})
	if err != nil {
		return err
	}
	for _, name := range []string{"resolution", "video_input", "input_images"} {
		if want[name] == "" || want[name] != got[name] {
			return errors.New("provider request changed or omitted a priced video spec")
		}
	}
	return nil
}
