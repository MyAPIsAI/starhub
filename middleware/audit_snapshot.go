package middleware

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"starhub/model"
)

type auditChangeCapture struct {
	kind, key string
	expected  int64
	before    *model.AuditSnapshot
}

func captureAuditChanges(r *http.Request) *auditChangeCapture {
	if r.Method != http.MethodPut && r.Method != http.MethodDelete {
		return nil
	}
	path := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(path) < 2 || path[0] != "api" || (path[1] != "region-profile" && path[1] != "incident" && path[1] != "service-group" && !(path[1] == "plaza" && len(path) == 3 && path[2] == "listings")) {
		return nil
	}
	if r.Body == nil {
		return nil
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20+1))
	r.Body = struct {
		io.Reader
		io.Closer
	}{io.MultiReader(bytes.NewReader(body), r.Body), r.Body}
	if err != nil || len(body) > 1<<20 {
		return nil
	}
	var input map[string]json.RawMessage
	if json.Unmarshal(body, &input) != nil {
		return nil
	}
	var expected int64
	if json.Unmarshal(input["expected_revision"], &expected) != nil || expected < 0 {
		return nil
	}
	capture := &auditChangeCapture{expected: expected}
	switch path[1] {
	case "plaza":
		capture.kind = "listing"
		_ = json.Unmarshal(input["model"], &capture.key)
	case "region-profile":
		capture.kind = "region"
		if len(path) == 3 && path[2] == "features" {
			_ = json.Unmarshal(input["expected_profile_id"], &capture.key)
		} else if len(path) == 3 {
			capture.key = path[2]
		} else {
			_ = json.Unmarshal(input["id"], &capture.key)
		}
	case "incident":
		if len(path) != 3 {
			return nil
		}
		capture.kind, capture.key = "incident", path[2]
	case "service-group":
		capture.kind = "group"
		if len(path) == 4 && path[3] == "sla" {
			capture.kind, capture.key = "group-sla", path[2]
		} else if len(path) == 4 && path[3] == "routing" {
			capture.kind, capture.key = "group-routing", path[2]
		} else if len(path) == 3 {
			capture.key = path[2]
		} else {
			_ = json.Unmarshal(input["group_id"], &capture.key)
		}
	}
	if capture.key == "" {
		return nil
	}
	capture.before, err = model.ReadAuditSnapshot(r.Context(), capture.kind, capture.key)
	if err != nil {
		return nil
	}
	return capture
}
