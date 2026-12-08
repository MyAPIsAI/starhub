package controller

import (
	"encoding/json"
	"fmt"
	"strings"

	"starhub/middleware"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/channel/azure"
)

// Rewrite only the reviewed route's provider model. Public authorization,
// pricing, logs and client-facing IDs remain associated with the public model.
func resourceUpstreamCall(ch *model.Channel, public string, call upstreamCall) (upstreamCall, error) {
	if ch.Type == channel.ChannelTypeAzure {
		deployment := public
		if ch.RuntimeModel != "" {
			deployment = ch.RuntimeModel
		}
		if err := azure.ValidateDeployment(deployment); err != nil {
			return call, err
		}
		adaptor, err := azure.New(ch.APIVersion)
		if err != nil {
			return call, err
		}
		call.url = adaptor.ChatURL(ch.BaseURL, call.key, deployment, false)
		if call.url == "" {
			return call, fmt.Errorf("invalid Azure connection")
		}
	}
	if ch.RuntimeModel == "" || ch.RuntimeModel == public {
		return call, nil
	}
	if strings.HasPrefix(call.contentType, "multipart/form-data") {
		body, err := middleware.RewriteMultipartModel(call.contentType, call.body, ch.RuntimeModel)
		call.body = body
		return call, err
	}
	if ch.Type == channel.ChannelTypeGemini || ch.Type == channel.ChannelTypeVertex {
		// Gemini model names are validated as path components by its parser.
		old := "/models/" + public + ":"
		mapped := "/models/" + ch.RuntimeModel + ":"
		if !strings.Contains(call.url, old) && !strings.Contains(call.url, mapped) {
			return call, fmt.Errorf("reviewed Gemini model path is unavailable")
		}
		call.url = strings.Replace(call.url, old, mapped, 1)
		if strings.Contains(call.url, ":batchEmbedContents") {
			var body map[string]json.RawMessage
			if err := json.Unmarshal(call.body, &body); err != nil {
				return call, err
			}
			var requests []map[string]json.RawMessage
			if err := json.Unmarshal(body["requests"], &requests); err != nil {
				return call, err
			}
			name, _ := json.Marshal("models/" + ch.RuntimeModel)
			for _, request := range requests {
				request["model"] = name
			}
			body["requests"], _ = json.Marshal(requests)
			call.body, _ = json.Marshal(body)
		}
		return call, nil
	}
	var body map[string]json.RawMessage
	if json.Unmarshal(call.body, &body) != nil || body == nil {
		return call, fmt.Errorf("reviewed model rewrite requires a JSON object")
	}
	name, _ := json.Marshal(ch.RuntimeModel)
	body["model"] = name
	encoded, err := json.Marshal(body)
	call.body = encoded
	return call, err
}
