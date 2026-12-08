package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

func TestResourceEntryTakeoverActualRouter(t *testing.T) {
	t.Setenv("STARHUB_STAFF_SECURITY_ENFORCED", "false")
	env := setupRelayApp(t)
	ctx := context.Background()
	legacy := model.ResourceSnapshot{ID: "legacy-http", Sequence: 50, PublishedAt: time.Now().UTC().Format(time.RFC3339), Source: "legacy-http", Channels: []model.ResourceChannel{}, Instances: []model.ResourceInstance{}}
	if _, err := model.SaveResourceSnapshot(ctx, 0, legacy); err != nil {
		t.Fatal(err)
	}
	input := model.ResourceEntryExport{Schema: 1, Revision: 1, GeneratedAt: time.Now().UTC(), Channels: []model.ResourceEntryChannel{{ID: 100000, Name: "Manual source", TypeCode: 1, BaseURL: "https://provider.invalid", Enabled: true, Groups: []string{"default"}, KeyMode: "random", EndpointGeneration: "endpoint-1", Keys: []string{"private-takeover-key"}, Resources: []model.ResourceEntryResource{{ModelName: "alpha", UpstreamModel: "alpha", RouteKey: "100000:alpha", Enabled: true, Groups: []string{"default"}, EndpointTypes: []string{"openai"}, Generation: "resource-1"}}}}}
	var calls atomic.Int32
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		current := input
		current.GeneratedAt = time.Now().UTC()
		json.NewEncoder(w).Encode(map[string]any{"success": true, "data": current})
	}))
	defer source.Close()
	t.Setenv("RESOURCE_ENTRY_IMPORT_URL", source.URL)
	t.Setenv("RESOURCE_ENTRY_IMPORT_TOKEN", strings.Repeat("t", 32))
	t.Setenv("RESOURCE_ENTRY_IMPORT_SOURCE", "primary")
	t.Setenv("RESOURCE_ENTRY_IMPORT_INTERVAL", "0")
	t.Setenv("STARHUB_RESOURCE_ENTRY_BACKUP_DIR", t.TempDir())
	admin := &model.User{Username: "takeover-admin", Role: common.RoleAdmin, Status: common.StatusEnabled, AffCode: common.GenerateAffCode()}
	if err := model.CreateUser(admin); err != nil {
		t.Fatal(err)
	}
	session := middleware.Sessions.CreateConfirmed(admin, time.Hour, "", "")
	t.Cleanup(func() { middleware.Sessions.Remove(session) })
	for _, path := range []string{"/api/resource/entry-import/takeover-preview", "/api/resource/entry-import/takeover"} {
		for _, token := range []string{"", env.apiKey, session} {
			res := doRequest(env.base, "POST", path, token, map[string]any{})
			want := 401
			if token == session {
				want = 403
			}
			if res.Status != want {
				t.Fatalf("unauthorized takeover: %d %s", res.Status, res.Body)
			}
		}
	}
	if calls.Load() != 0 {
		t.Fatal("unauthorized request reached source")
	}
	if res := doRequest(env.base, "POST", "/api/resource/entry-import", env.session, map[string]any{}); res.Status != 409 {
		t.Fatal("normal import replaced legacy inventory")
	}
	previewPath := "/api/resource/entry-import/takeover-preview"
	if res := doRequest(env.base, "POST", previewPath, env.session, map[string]any{"url": source.URL}); res.Status != 400 {
		t.Fatal("client-selected source accepted")
	}
	res := doRequest(env.base, "POST", previewPath, env.session, map[string]any{})
	var preview struct {
		Data model.ResourceEntryTakeoverPreview `json:"data"`
	}
	if res.Status != 200 || json.Unmarshal([]byte(res.Body), &preview) != nil || len(preview.Data.ReviewDigest) != 64 {
		t.Fatalf("preview: %d %s", res.Status, res.Body)
	}
	if strings.Contains(res.Body, "private-takeover-key") || strings.Contains(res.Body, source.URL) || strings.Contains(res.Body, "provider.invalid") {
		t.Fatal("preview leaked connection details")
	}
	res = doRequest(env.base, "POST", "/api/resource/entry-import/takeover", env.session, map[string]any{"review_digest": preview.Data.ReviewDigest})
	if res.Status != 200 || strings.Contains(res.Body, "private-takeover-key") {
		t.Fatalf("commit: %d %s", res.Status, res.Body)
	}
	if res = doRequest(env.base, "POST", "/api/resource/entry-import", env.session, map[string]any{}); res.Status != 200 {
		t.Fatalf("repeat pull: %s", res.Body)
	}
	catalog, err := model.ReadResourceCatalog(ctx)
	if err != nil || len(catalog.Snapshot.Instances) != 1 {
		t.Fatal("incoming resource missing")
	}
	for _, placement := range catalog.Placements {
		if placement.Enabled {
			t.Fatal("takeover automatically published")
		}
	}
}
