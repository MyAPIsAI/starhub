package service

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
)

type resourceDiagnosticError struct {
	Status                 int
	Code, Field, RequestID string
}

func (e *resourceDiagnosticError) Unwrap() error { return resourceHTTPError(e.Status) }
func (e *resourceDiagnosticError) Error() string {
	message := resourceHTTPError(e.Status).Error()
	for _, pair := range [][2]string{{"code", e.Code}, {"field", e.Field}, {"request_id", e.RequestID}} {
		if pair[1] != "" {
			message += fmt.Sprintf(" %s=%s", pair[0], pair[1])
		}
	}
	return message
}

var resourceDiagnosticID = regexp.MustCompile(`^(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12})$`)
var resourceDiagnosticField = regexp.MustCompile(`^(?:schema|source|instance_id|attempts(?:\[[0-9]{1,2}\])?(?:\.(?:attempt_id|resource_key|endpoint_generation|protocol|capability|requested_capabilities|group|affinity|channel_id|model|started_at|ended_at|outcome|status|input_tokens|output_tokens|duration_ms|first_content_ms|stream|retry|routing_trace))?)$`)

// Resource responses are untrusted. Only known machine codes and field names
// leave this parser; messages and unknown values never enter persistent logs.
func resourceResponseError(response *http.Response) error {
	diagnostic := &resourceDiagnosticError{Status: response.StatusCode}
	var body struct {
		Code      string `json:"code"`
		Field     string `json:"field"`
		RequestID string `json:"request_id"`
		Error     struct {
			Code  string `json:"code"`
			Field string `json:"field"`
		} `json:"error"`
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 8193))
	if err == nil && len(data) <= 8192 && json.Unmarshal(data, &body) == nil {
		if body.Code == "" {
			body.Code = body.Error.Code
		}
		if body.Field == "" {
			body.Field = body.Error.Field
		}
		switch body.Code {
		case "invalid_request", "invalid_metadata", "invalid_schema", "conflict", "unsupported_schema", "unauthorized", "forbidden", "validation_failed", "payload_too_large", "rate_limited", "internal_error":
			diagnostic.Code = body.Code
		}
		if resourceDiagnosticField.MatchString(body.Field) {
			diagnostic.Field = body.Field
		}
		if resourceDiagnosticID.MatchString(body.RequestID) {
			diagnostic.RequestID = body.RequestID
		}
	}
	if header := strings.TrimSpace(response.Header.Get("X-Request-Id")); resourceDiagnosticID.MatchString(header) {
		diagnostic.RequestID = header
	}
	return diagnostic
}
