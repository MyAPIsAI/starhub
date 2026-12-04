package gemini

import (
	"strings"

	"starhub/relay/channel"
	"starhub/relay/dto"
)

// The Gemini adaptor converts the OpenAI non-chat modes whose endpoints
// embed the model: /v1/embeddings becomes batchEmbedContents and image
// generation becomes an Imagen :predict call (model prefixed "imagen").

// ModeURLForModel builds the model-aware endpoint of a supported mode.
func (Adaptor) ModeURLForModel(baseURL, model string, mode channel.RelayMode) (string, error) {
	switch mode {
	case channel.RelayModeEmbeddings:
		return chatBase(baseURL) + "/models/" + model + ":batchEmbedContents", nil
	case channel.RelayModeImageGeneration:
		if strings.HasPrefix(strings.ToLower(model), "imagen") {
			return chatBase(baseURL) + "/models/" + model + ":predict", nil
		}
	}
	return "", channel.ErrUnsupportedMode
}

// ConvertModeRequest converts an OpenAI-format mode body into the Gemini
// wire format.
func (Adaptor) ConvertModeRequest(mode channel.RelayMode, model string, body []byte) ([]byte, error) {
	switch mode {
	case channel.RelayModeEmbeddings:
		req, err := dto.ParseEmbeddingRequest(body)
		if err != nil {
			return nil, err
		}
		return dto.BuildGeminiEmbedRequest(model, req)
	case channel.RelayModeImageGeneration:
		if !strings.HasPrefix(strings.ToLower(model), "imagen") {
			return nil, channel.ErrUnsupportedMode
		}
		req, err := dto.ParseImageRequest(body)
		if err != nil {
			return nil, err
		}
		return dto.BuildGeminiImagePredictRequest(req)
	}
	return nil, channel.ErrUnsupportedMode
}

// ConvertModeResponse converts a Gemini mode response into the OpenAI wire
// format (the returned usage feeds settlement).
func (Adaptor) ConvertModeResponse(mode channel.RelayMode, body []byte) ([]byte, *dto.Usage, error) {
	switch mode {
	case channel.RelayModeEmbeddings:
		return dto.ParseGeminiEmbedResponse(body)
	case channel.RelayModeImageGeneration:
		out, err := dto.ParseGeminiImagePredictResponse(body)
		return out, nil, err
	}
	return nil, nil, channel.ErrUnsupportedMode
}

func (a Adaptor) ConvertModeResponseForRequest(mode channel.RelayMode, model string, requestBody, body []byte) ([]byte, *dto.Usage, error) {
	if mode != channel.RelayModeEmbeddings {
		return a.ConvertModeResponse(mode, body)
	}
	req, err := dto.ParseEmbeddingRequest(requestBody)
	if err != nil {
		return nil, nil, err
	}
	return dto.ParseGeminiEmbedResponseForRequest(body, model, req)
}

// chatBase is the versioned API root shared by chat and mode endpoints
// (a base URL ending with /v1 or /v1beta pins the version).
func chatBase(baseURL string) string {
	base := trimBase(baseURL)
	if strings.HasSuffix(base, "/v1") || strings.HasSuffix(base, "/v1beta") {
		return base
	}
	return base + "/v1beta"
}
