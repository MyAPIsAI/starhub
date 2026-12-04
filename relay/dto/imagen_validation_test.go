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
	for _, raw := range []string{`{"predictions":[{}]}`, `{"predictions":[{"bytesBase64Encoded":""}]}`, `{"predictions":[{"bytesBase64Encoded":"!!!"}]}`} {
		if _, err := ParseGeminiImagePredictResponse([]byte(raw)); err == nil {
			t.Fatalf("empty image billed as success: %s", raw)
		}
	}
	b, err := ParseGeminiImagePredictResponse([]byte(`{"predictions":[{},{"bytesBase64Encoded":"QUJD"}]}`))
	if err != nil || strings.Count(string(b), "b64_json") != 1 {
		t.Fatalf("filtered image count wrong: %s %v", b, err)
	}
}
