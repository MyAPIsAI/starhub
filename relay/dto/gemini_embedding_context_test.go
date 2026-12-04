package dto

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"
)

func TestGeminiEmbeddingRequestContext(t *testing.T) {
	req, _ := ParseEmbeddingRequest([]byte(`{"model":"public","input":"hello","encoding_format":"base64","dimensions":2}`))
	body, _, err := ParseGeminiEmbedResponseForRequest([]byte(`{"embeddings":[{"values":[1,0.5]}]}`), "public", req)
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Model string `json:"model"`
		Data  []struct {
			Embedding string `json:"embedding"`
		} `json:"data"`
	}
	_ = json.Unmarshal(body, &out)
	packed, err := base64.StdEncoding.DecodeString(out.Data[0].Embedding)
	if err != nil || out.Model != "public" || len(packed) != 8 || math.Float32frombits(binary.LittleEndian.Uint32(packed[4:])) != 0.5 {
		t.Fatalf("encoding lost: %s %v", body, err)
	}
	for _, raw := range []string{`{"embeddings":[{"values":[]}]}`, `{"embeddings":[{"values":[1]}]}`, `{"embeddings":[{"values":[1,2]},{"values":[3,4]}]}`} {
		if _, _, err := ParseGeminiEmbedResponseForRequest([]byte(raw), "public", req); err == nil {
			t.Fatalf("invalid response accepted: %s", raw)
		}
	}
}
