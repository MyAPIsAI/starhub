package dto

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"math"
	"strings"
)

// ---------------------------------------------------------------------------
// OpenAI embeddings <-> Gemini batchEmbedContents
// ---------------------------------------------------------------------------

// BuildGeminiEmbedRequest converts an OpenAI /v1/embeddings body into a
// Gemini batchEmbedContents body (a single-item input also rides the batch
// form so the endpoint is deterministic without inspecting the body).
func BuildGeminiEmbedRequest(model string, req *EmbeddingRequest) ([]byte, error) {
	if req == nil {
		return nil, errors.New("embedding request is required")
	}
	requests := make([]map[string]any, 0, len(req.Items))
	for _, item := range req.Items {
		entry := map[string]any{
			// The batch form names the model per request.
			"model":   "models/" + model,
			"content": map[string]any{"parts": []map[string]any{{"text": item}}},
		}
		if req.Dimensions != nil && *req.Dimensions > 0 {
			entry["outputDimensionality"] = *req.Dimensions
		}
		requests = append(requests, entry)
	}
	return json.Marshal(map[string]any{"requests": requests})
}

// ParseGeminiEmbedResponse converts a Gemini batchEmbedContents (or single
// embedContent) response into the OpenAI /v1/embeddings wire format. The
// upstream usageMetadata becomes the OpenAI usage block so the existing
// settlement parsing works unchanged.
func ParseGeminiEmbedResponse(body []byte) ([]byte, *Usage, error) {
	return ParseGeminiEmbedResponseForRequest(body, "", nil)
}

// ParseGeminiEmbedResponseForRequest preserves output encoding and verifies cardinality.
func ParseGeminiEmbedResponseForRequest(body []byte, model string, req *EmbeddingRequest) ([]byte, *Usage, error) {
	var resp struct {
		Embeddings []struct {
			Values []float64 `json:"values"`
		} `json:"embeddings"`
		Embedding *struct {
			Values []float64 `json:"values"`
		} `json:"embedding"`
		Usage *struct {
			Prompt int64 `json:"promptTokenCount"`
			Total  int64 `json:"totalTokenCount"`
		} `json:"usageMetadata"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, nil, err
	}
	vectors := resp.Embeddings
	if vectors == nil && resp.Embedding != nil {
		vectors = []struct {
			Values []float64 `json:"values"`
		}{*resp.Embedding}
	}
	if len(vectors) == 0 {
		return nil, nil, errors.New("Gemini embedding response carries no vectors")
	}
	if req != nil && len(vectors) != len(req.Items) {
		return nil, nil, errors.New("embedding result count does not match input count")
	}
	data := make([]map[string]any, 0, len(vectors))
	for i, vector := range vectors {
		if len(vector.Values) == 0 || len(vector.Values) != len(vectors[0].Values) {
			return nil, nil, errors.New("empty or inconsistent embedding dimensions")
		}
		if req != nil && req.Dimensions != nil && len(vector.Values) != *req.Dimensions {
			return nil, nil, errors.New("embedding dimensions do not match request")
		}
		var embedding any = vector.Values
		if req != nil && req.EncodingFormat == "base64" {
			encoded := make([]byte, len(vector.Values)*4)
			for j, value := range vector.Values {
				if math.Abs(value) > math.MaxFloat32 {
					return nil, nil, errors.New("embedding exceeds float32 range")
				}
				binary.LittleEndian.PutUint32(encoded[j*4:], math.Float32bits(float32(value)))
			}
			embedding = base64.StdEncoding.EncodeToString(encoded)
		}
		data = append(data, map[string]any{
			"object":    "embedding",
			"embedding": embedding,
			"index":     i,
		})
	}
	out := map[string]any{"object": "list", "data": data}
	if model != "" {
		out["model"] = model
	}
	usage := &Usage{UsageSource: "upstream_adapted"}
	if resp.Usage != nil {
		usage.PromptTokens = resp.Usage.Prompt
		out["usage"] = map[string]any{
			"prompt_tokens": resp.Usage.Prompt,
			"total_tokens":  resp.Usage.Total,
		}
	}
	encoded, err := json.Marshal(out)
	if err != nil {
		return nil, nil, err
	}
	return encoded, usage, nil
}

// ---------------------------------------------------------------------------
// OpenAI images <-> Gemini Imagen predict
// ---------------------------------------------------------------------------

// imagenDefaultSampleCount is the number of images Imagen generates when a
// request names none, as Google's GenAI SDK documents it ("currently 4").
const imagenDefaultSampleCount = 4

// ImagenSampleCount returns the image count an Imagen request will deliver:
// the requested n or Google's documented default. The admission path uses
// it so the pre-charge matches the settlement.
func ImagenSampleCount(req *ImageRequest) uint {
	if req == nil || req.N == nil || *req.N == 0 {
		return imagenDefaultSampleCount
	}
	return *req.N
}

// BuildGeminiImagePredictRequest converts an OpenAI /v1/images/generations
// body into an Imagen instances/parameters predict body.
func BuildGeminiImagePredictRequest(req *ImageRequest) ([]byte, error) {
	if req == nil || req.Prompt == "" {
		return nil, fmt.Errorf("the \"prompt\" field is required")
	}
	if req.ResponseFormat != "" && req.ResponseFormat != "b64_json" {
		return nil, fmt.Errorf("Imagen supports b64_json response_format only")
	}
	switch strings.ToLower(strings.TrimSpace(req.Quality)) {
	case "", "standard", "hd", "high", "1k", "2k":
	default:
		return nil, fmt.Errorf("unsupported Imagen quality %q", req.Quality)
	}
	if req.Style != "" || len(req.Extra) > 0 {
		return nil, fmt.Errorf("%w: Imagen extension controls", ErrUnsupportedConversion)
	}
	if err := req.ValidateN(); err != nil {
		return nil, err
	}
	if ImagenSampleCount(req) > 4 {
		return nil, fmt.Errorf("Imagen sample count must be between 1 and 4")
	}
	parameters := map[string]any{"sampleCount": int(ImagenSampleCount(req))}
	aspect := imagenAspectRatio(req.Size)
	if aspect == "" {
		return nil, fmt.Errorf("unsupported Imagen size %q", req.Size)
	}
	parameters["aspectRatio"] = aspect
	if req.Watermark != nil {
		parameters["addWatermark"] = *req.Watermark
	}
	if size := imagenImageSize(req.Quality); size != "" {
		parameters["imageSize"] = size
	}
	return json.Marshal(map[string]any{
		"instances":  []map[string]any{{"prompt": req.Prompt}},
		"parameters": parameters,
	})
}

// imagenAspectRatio maps the OpenAI size grid onto Imagen aspect ratios; an
// absent or "auto" size is made explicit as Imagen's 1:1 default.
func imagenAspectRatio(size string) string {
	switch strings.TrimSpace(strings.ToLower(size)) {
	case "", "auto", "1024x1024":
		return "1:1"
	case "768x1024":
		return "3:4"
	case "1024x768":
		return "4:3"
	case "1024x1792", "768x1344":
		return "9:16"
	case "1792x1024", "1344x768":
		return "16:9"
	}
	return ""
}

// imagenImageSize maps the OpenAI quality knob onto Imagen imageSize
// (Google documents 1K/2K for the Standard and Ultra models).
func imagenImageSize(quality string) string {
	switch strings.TrimSpace(strings.ToLower(quality)) {
	case "hd", "high", "2k":
		return "2K"
	}
	return ""
}

// ParseGeminiImagePredictResponse converts an Imagen predict response into
// the OpenAI /v1/images/generations wire format (b64_json entries, so the
// generic image walker and the per-image billing keep working).
func ParseGeminiImagePredictResponse(body []byte) ([]byte, error) {
	var resp struct {
		Predictions []struct {
			MimeType           string `json:"mimeType"`
			BytesBase64Encoded string `json:"bytesBase64Encoded"`
		} `json:"predictions"`
		Error json.RawMessage `json:"error"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, err
	}
	if len(resp.Error) > 0 && string(resp.Error) != "null" {
		return nil, fmt.Errorf("Imagen upstream error: %s", strings.TrimSpace(string(resp.Error)))
	}
	if len(resp.Predictions) == 0 {
		return nil, errors.New("Imagen response carries no predictions")
	}
	data := make([]map[string]any, 0, len(resp.Predictions))
	for i, prediction := range resp.Predictions {
		if strings.TrimSpace(prediction.BytesBase64Encoded) == "" {
			continue
		}
		decoded, err := base64.StdEncoding.DecodeString(prediction.BytesBase64Encoded)
		if err != nil {
			decoded, err = base64.RawStdEncoding.DecodeString(prediction.BytesBase64Encoded)
		}
		if err != nil || !validImagenImage(decoded, prediction.MimeType) {
			continue
		}
		data = append(data, map[string]any{"b64_json": prediction.BytesBase64Encoded, "index": i})
	}
	if len(data) == 0 {
		return nil, errors.New("Imagen response carries no usable images")
	}
	return json.Marshal(map[string]any{"created": 0, "data": data})
}

// Bound the decoded pixel allocation before verifying the complete image.
func validImagenImage(data []byte, mime string) bool {
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	const maxPixels = 16 << 20
	if err != nil || (format != "png" && format != "jpeg") || config.Width <= 0 || config.Height <= 0 || config.Width > maxPixels/config.Height || mime != "" && mime != "image/"+format {
		return false
	}
	_, _, err = image.Decode(bytes.NewReader(data))
	return err == nil
}
