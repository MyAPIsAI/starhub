package dto

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBuildGeminiEmbedRequest(t *testing.T) {
	req, err := ParseEmbeddingRequest([]byte(`{"model":"text-embedding-004","input":["Hello","World"],"dimensions":256}`))
	if err != nil {
		t.Fatal(err)
	}
	body, err := BuildGeminiEmbedRequest("text-embedding-004", req)
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Requests []struct {
			Model                string `json:"model"`
			OutputDimensionality *int   `json:"outputDimensionality"`
			Content              struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"requests"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatalf("unmarshal: %v (%s)", err, body)
	}
	if len(out.Requests) != 2 || out.Requests[0].Model != "models/text-embedding-004" ||
		out.Requests[0].Content.Parts[0].Text != "Hello" || out.Requests[1].Content.Parts[0].Text != "World" {
		t.Fatalf("requests wrong: %s", body)
	}
	if out.Requests[0].OutputDimensionality == nil || *out.Requests[0].OutputDimensionality != 256 {
		t.Fatalf("dimensions lost: %s", body)
	}
}

func TestBuildGeminiEmbedRequestSingle(t *testing.T) {
	req, err := ParseEmbeddingRequest([]byte(`{"model":"m","input":"only"}`))
	if err != nil {
		t.Fatal(err)
	}
	body, err := BuildGeminiEmbedRequest("m", req)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"text":"only"`) || strings.Contains(string(body), "outputDimensionality") {
		t.Fatalf("single item wrong: %s", body)
	}
}

func TestParseGeminiEmbedResponse(t *testing.T) {
	body, usage, err := ParseGeminiEmbedResponse([]byte(`{"embeddings":[{"values":[0.1,0.2]},{"values":[0.3,0.4]}],"usageMetadata":{"promptTokenCount":12,"totalTokenCount":12}}`))
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Object string `json:"object"`
		Data   []struct {
			Object    string    `json:"object"`
			Embedding []float64 `json:"embedding"`
			Index     int       `json:"index"`
		} `json:"data"`
		Usage *EmbeddingUsage `json:"usage"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatalf("unmarshal: %v (%s)", err, body)
	}
	if out.Object != "list" || len(out.Data) != 2 || out.Data[0].Index != 0 || out.Data[1].Index != 1 ||
		len(out.Data[0].Embedding) != 2 || out.Data[1].Embedding[0] != 0.3 {
		t.Fatalf("data wrong: %s", body)
	}
	if out.Usage == nil || out.Usage.PromptTokens != 12 {
		t.Fatalf("usage lost: %s", body)
	}
	if usage == nil || usage.PromptTokens != 12 {
		t.Fatalf("returned usage wrong: %+v", usage)
	}
}

func TestParseGeminiEmbedResponseSingleVector(t *testing.T) {
	body, _, err := ParseGeminiEmbedResponse([]byte(`{"embedding":{"values":[1,2]},"usageMetadata":{"promptTokenCount":3,"totalTokenCount":3}}`))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"embedding":[1,2]`) || !strings.Contains(string(body), `"prompt_tokens":3`) {
		t.Fatalf("single vector wrong: %s", body)
	}
}

func TestParseGeminiEmbedResponseRejectsEmpty(t *testing.T) {
	if _, _, err := ParseGeminiEmbedResponse([]byte(`{}`)); err == nil {
		t.Fatal("empty embedding response accepted")
	}
}

func TestBuildGeminiImagePredictRequest(t *testing.T) {
	req, err := ParseImageRequest([]byte(`{"model":"imagen-4.0-generate-001","prompt":"a cat","n":2,"size":"1792x1024","quality":"hd"}`))
	if err != nil {
		t.Fatal(err)
	}
	body, err := BuildGeminiImagePredictRequest(req)
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Instances []struct {
			Prompt string `json:"prompt"`
		} `json:"instances"`
		Parameters struct {
			SampleCount      int    `json:"sampleCount"`
			AspectRatio      string `json:"aspectRatio"`
			ImageSize        string `json:"imageSize"`
			PersonGeneration string `json:"personGeneration"`
		} `json:"parameters"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatalf("unmarshal: %v (%s)", err, body)
	}
	if len(out.Instances) != 1 || out.Instances[0].Prompt != "a cat" {
		t.Fatalf("instances wrong: %s", body)
	}
	if out.Parameters.SampleCount != 2 || out.Parameters.AspectRatio != "16:9" || out.Parameters.ImageSize != "2K" {
		t.Fatalf("parameters wrong: %s", body)
	}
}

func TestBuildGeminiImagePredictRequestDefaults(t *testing.T) {
	req, err := ParseImageRequest([]byte(`{"model":"imagen-4.0-generate-001","prompt":"a cat"}`))
	if err != nil {
		t.Fatal(err)
	}
	if ImagenSampleCount(req) != 4 {
		t.Fatalf("imagen default sample count must be 4, got %d", ImagenSampleCount(req))
	}
	body, err := BuildGeminiImagePredictRequest(req)
	if err != nil {
		t.Fatal(err)
	}
	// No size and no quality: aspect ratio defaults to 1:1, imageSize unset.
	if !strings.Contains(string(body), `"sampleCount":4`) || !strings.Contains(string(body), `"aspectRatio":"1:1"`) ||
		strings.Contains(string(body), "imageSize") {
		t.Fatalf("defaults wrong: %s", body)
	}
	if _, err := BuildGeminiImagePredictRequest(&ImageRequest{}); err == nil {
		t.Fatal("missing prompt accepted")
	}
}

func TestParseGeminiImagePredictResponse(t *testing.T) {
	body, err := ParseGeminiImagePredictResponse([]byte(`{"predictions":[{"bytesBase64Encoded":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC","mimeType":"image/png"},{"bytesBase64Encoded":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAEAAAFAAL1TUHOAAAAAElFTkSuQmCC"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Data []struct {
			B64 string `json:"b64_json"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		t.Fatalf("unmarshal: %v (%s)", err, body)
	}
	if len(out.Data) != 2 || out.Data[0].B64 != "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC" || out.Data[1].B64 != "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAEAAAFAAL1TUHOAAAAAElFTkSuQmCC" {
		t.Fatalf("data wrong: %s", body)
	}
	if _, err := ParseGeminiImagePredictResponse([]byte(`{"error":{"code":429,"message":"quota"}}`)); err == nil {
		t.Fatal("upstream error accepted")
	}
	if _, err := ParseGeminiImagePredictResponse([]byte(`{}`)); err == nil {
		t.Fatal("empty predictions accepted")
	}
}
