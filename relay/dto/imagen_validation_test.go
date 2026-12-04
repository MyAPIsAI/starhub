package dto

import (
	"strings"
	"testing"
)

func TestImagenRejectsLossyRequestAndEmptyImages(t *testing.T) {
	for _, extra := range []string{`,"size":"1536x1024"`, `,"response_format":"url"`, `,"n":5`, `,"quality":"unknown"`} {
		req, err := ParseImageRequest([]byte(`{"model":"imagen-4","prompt":"cat"` + extra + `}`))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := BuildGeminiImagePredictRequest(req); err == nil {
			t.Fatalf("lossy request accepted: %s", extra)
		}
	}
	for _, raw := range []string{`{"predictions":[{"bytesBase64Encoded":"QUJD"}]}`, `{"predictions":[{"bytesBase64Encoded":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1Pe"}]}`, `{"predictions":[{}]}`, `{"predictions":[{"bytesBase64Encoded":""}]}`, `{"predictions":[{"bytesBase64Encoded":"!!!"}]}`} {
		if _, err := ParseGeminiImagePredictResponse([]byte(raw)); err == nil {
			t.Fatalf("empty image billed as success: %s", raw)
		}
	}
	b, err := ParseGeminiImagePredictResponse([]byte(`{"predictions":[{},{"bytesBase64Encoded":"QUJD"},{"bytesBase64Encoded":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC"}]}`))
	if err != nil || strings.Count(string(b), "b64_json") != 1 {
		t.Fatalf("filtered image count wrong: %s %v", b, err)
	}
}

func TestImagenAliasRetainsExtensionsWithDefaultCount(t *testing.T) {
	req, err := ParseImageRequest([]byte(`{"model":"public-image","prompt":"cat","negative_prompt":"clouds"}`))
	if err != nil {
		t.Fatal(err)
	}
	n := uint(req.Count())
	req.N = &n
	body, err := req.MarshalBody()
	if err != nil {
		t.Fatal(err)
	}
	req, err = ParseImageRequest(body)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := BuildGeminiImagePredictRequest(req); err == nil {
		t.Fatalf("extension silently lost: %s", body)
	}
}
