package middleware

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"starhub/model"
)

func TestRequestTimingSeparatesResponseCompletionFromSettlement(t *testing.T) {
	if err := model.InitDB(filepath.Join(t.TempDir(), "timing.db")); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = model.CloseDB() })
	handler := RequestLog(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(20 * time.Millisecond)
		first := time.Since(RequestObservation(r.Context()).StartedAt).Milliseconds()
		RequestObservation(r.Context()).Entry.FirstContentMS = &first
		w.WriteHeader(200)
		MarkResponseCompleted(r.Context())
		time.Sleep(40 * time.Millisecond)
		MarkResponseCompleted(r.Context())
		SetRequestFailure(r.Context(), "billing", "settlement_failed", "Usage settlement failed.")
		RequestObservation(r.Context()).Outcome = 2
	}))
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil))
	var entry model.Log
	if err := model.DB.First(&entry).Error; err != nil {
		t.Fatal(err)
	}
	if entry.TimingVersion != 1 || !entry.ResponseCompleted || entry.ResponseDurationMS == nil || *entry.ResponseDurationMS < *entry.FirstContentMS || entry.RequestDurationMS < *entry.ResponseDurationMS+30 || entry.Status != 2 {
		t.Fatalf("response and settlement clocks are conflated: %+v", entry)
	}
}
