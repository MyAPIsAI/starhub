package gemini

import (
	"testing"

	"starhub/relay/channel"
)

func TestModeURLForModel(t *testing.T) {
	adaptor := New()
	if url, err := adaptor.ModeURLForModel("https://proxy.test", "text-embedding-004", channel.RelayModeEmbeddings); err != nil || url != "https://proxy.test/v1beta/models/text-embedding-004:batchEmbedContents" {
		t.Fatalf("embeddings URL wrong: %s %v", url, err)
	}
	if url, err := adaptor.ModeURLForModel("", "imagen-4.0-generate-001", channel.RelayModeImageGeneration); err != nil || url != "https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-generate-001:predict" {
		t.Fatalf("imagen URL wrong: %s %v", url, err)
	}
	if _, err := adaptor.ModeURLForModel("", "gemini-2.5-flash-image", channel.RelayModeImageGeneration); err != channel.ErrUnsupportedMode {
		t.Fatalf("non-imagen image model must be unsupported: %v", err)
	}
	if _, err := adaptor.ModeURLForModel("", "m", channel.RelayModeTTS); err != channel.ErrUnsupportedMode {
		t.Fatalf("tts must be unsupported: %v", err)
	}
}

func TestConvertModeRoundTrip(t *testing.T) {
	adaptor := New()
	body, err := adaptor.ConvertModeRequest(channel.RelayModeEmbeddings, "text-embedding-004", []byte(`{"model":"text-embedding-004","input":["hi"]}`))
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != `{"requests":[{"content":{"parts":[{"text":"hi"}]},"model":"models/text-embedding-004"}]}` {
		t.Fatalf("converted body wrong: %s", body)
	}
	converted, usage, err := adaptor.ConvertModeResponse(channel.RelayModeEmbeddings, []byte(`{"embeddings":[{"values":[1]}],"usageMetadata":{"promptTokenCount":5,"totalTokenCount":5}}`))
	if err != nil {
		t.Fatal(err)
	}
	if usage == nil || usage.PromptTokens != 5 || converted == nil {
		t.Fatalf("converted response wrong: %s %v", converted, usage)
	}
	// The image mode converts only for imagen models.
	if _, err := adaptor.ConvertModeRequest(channel.RelayModeImageGeneration, "gemini-2.5-flash", []byte(`{}`)); err != channel.ErrUnsupportedMode {
		t.Fatalf("non-imagen conversion must be unsupported: %v", err)
	}
	predictBody, err := adaptor.ConvertModeRequest(channel.RelayModeImageGeneration, "imagen-4.0-generate-001", []byte(`{"model":"imagen-4.0-generate-001","prompt":"cat"}`))
	if err != nil {
		t.Fatal(err)
	}
	if string(predictBody) != `{"instances":[{"prompt":"cat"}],"parameters":{"aspectRatio":"1:1","sampleCount":4}}` {
		t.Fatalf("predict body wrong: %s", predictBody)
	}
}
