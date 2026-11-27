package openai

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/relay/dto"
)

type observedResponse struct {
	*httptest.ResponseRecorder
	completed bool
	wrote     bool
}

func (w *observedResponse) RecordResponseComplete() { w.completed = true }
func (w *observedResponse) WriteHeader(code int) {
	w.wrote = true
	w.ResponseRecorder.WriteHeader(code)
}
func (w *observedResponse) Write(b []byte) (int, error) {
	w.wrote = true
	return w.ResponseRecorder.Write(b)
}

func TestNonstreamValidationBeforeCommit(t *testing.T) {
	for _, body := range []string{`{}`, `null`, `{"choices":[{}]}`, strings.Repeat(" ", maxResponseBytes) + `{}`} {
		w := &observedResponse{ResponseRecorder: httptest.NewRecorder()}
		resp := &http.Response{Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}
		if _, _, err := handleNonStream(w, resp); !errors.Is(err, dto.ErrInvalidChatResponse) || w.wrote || w.completed {
			t.Fatalf("invalid body committed: wrote=%v completed=%v error=%v", w.wrote, w.completed, err)
		}
		resp.Body = io.NopCloser(strings.NewReader(body))
		if _, err := (Adaptor{}).ParseChatResponse(resp); !errors.Is(err, dto.ErrInvalidChatResponse) {
			t.Fatalf("conversion accepted invalid body: %v", err)
		}
	}
	body := `{"choices":[{"message":{"content":"ok"}}],"extension":9007199254740993}`
	w := &observedResponse{ResponseRecorder: httptest.NewRecorder()}
	_, _, err := handleNonStream(w, &http.Response{Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))})
	if err != nil || !w.completed || w.Body.String() != body {
		t.Fatalf("valid passthrough changed: %s, %v", w.Body, err)
	}
}
