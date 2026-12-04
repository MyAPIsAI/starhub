package common

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestApiSuccessAndErrorResponses(t *testing.T) {
	rr := httptest.NewRecorder()
	ApiSuccess(rr, map[string]string{"status": "ok"})
	if rr.Code != http.StatusOK {
		t.Fatalf("ApiSuccess status = %d, want 200", rr.Code)
	}
	if ct := rr.Header().Get("Content-Type"); ct != "application/json; charset=utf-8" {
		t.Fatalf("Content-Type = %q, want application/json; charset=utf-8", ct)
	}
	var okBody struct {
		Success bool              `json:"success"`
		Message string            `json:"message"`
		Data    map[string]string `json:"data"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &okBody); err != nil {
		t.Fatalf("decoding ApiSuccess body failed: %v", err)
	}
	if !okBody.Success || okBody.Message != "" || okBody.Data["status"] != "ok" {
		t.Fatalf("unexpected ApiSuccess body: %+v", okBody)
	}

	errRR := httptest.NewRecorder()
	ApiError(errRR, http.StatusForbidden, "access denied")
	if errRR.Code != http.StatusForbidden {
		t.Fatalf("ApiError status = %d, want 403", errRR.Code)
	}
	var errBody APIResponse
	if err := json.Unmarshal(errRR.Body.Bytes(), &errBody); err != nil {
		t.Fatalf("decoding ApiError body failed: %v", err)
	}
	if errBody.Success || errBody.Message != "access denied" || errBody.Data != nil {
		t.Fatalf("unexpected ApiError body: %+v", errBody)
	}
}

func TestRelayErrorResponse(t *testing.T) {
	rr := httptest.NewRecorder()
	RelayError(rr, http.StatusTooManyRequests, "rate_limit_error", "rate_limited", "slow down")
	if rr.Code != http.StatusTooManyRequests {
		t.Fatalf("RelayError status = %d, want 429", rr.Code)
	}
	var body OpenAIErrorBody
	if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil {
		t.Fatalf("decoding RelayError body failed: %v", err)
	}
	if body.Error.Type != "rate_limit_error" || body.Error.Code != "rate_limited" || body.Error.Message != "slow down" {
		t.Fatalf("unexpected RelayError body: %+v", body)
	}
}

func TestWithValues(t *testing.T) {
	ctx := WithValues(context.Background(), CtxUserID, int64(7), CtxRole, RoleAdmin, CtxRequestModel, "gpt-4o", "dangling-key")
	if got, _ := ctx.Value(CtxUserID).(int64); got != 7 {
		t.Fatalf("CtxUserID = %d, want 7", got)
	}
	if got, _ := ctx.Value(CtxRole).(int); got != RoleAdmin {
		t.Fatalf("CtxRole = %d, want %d", got, RoleAdmin)
	}
	if got, _ := ctx.Value(CtxRequestModel).(string); got != "gpt-4o" {
		t.Fatalf("CtxRequestModel = %q, want gpt-4o", got)
	}
	if ctx.Value("dangling-key") != nil {
		t.Fatal("expected trailing odd key without value to be ignored")
	}

	// Overwriting an existing key replaces its value.
	ctx2 := WithValues(ctx, CtxRequestModel, "claude-3")
	if got, _ := ctx2.Value(CtxRequestModel).(string); got != "claude-3" {
		t.Fatalf("overwritten CtxRequestModel = %q, want claude-3", got)
	}
}
