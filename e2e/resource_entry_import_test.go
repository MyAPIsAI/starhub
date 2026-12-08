package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

func TestResourceEntryImportActualRouterAuthorizationPublicationAndRelay(t *testing.T) {
	testResourceEntryImportRouter(t, 1)
}
func TestAzureResourceEntryImportActualRouter(t *testing.T) { testResourceEntryImportRouter(t, 3) }

func testResourceEntryImportRouter(t *testing.T, provider int) {
	env := setupRelayApp(t)
	var upstreamCalls atomic.Int32
	var expectedVersion atomic.Value
	expectedVersion.Store("2024-10-21")
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		correct := r.URL.Path == "/v1/chat/completions" && r.Header.Get("Authorization") == "Bearer "+upstreamKey
		if provider == 3 {
			correct = r.URL.Path == "/openai/deployments/provider-model/chat/completions" && r.URL.Query().Get("api-version") == expectedVersion.Load().(string) && r.Header.Get("api-key") == upstreamKey && r.Header.Get("Authorization") == ""
		}
		if !correct {
			t.Error("wrong upstream path or credential")
		}
		var body struct {
			Model string `json:"model"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Model != "provider-model" {
			t.Error("source upstream model was not forwarded")
		}
		upstreamCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"id":"entry-chat","model":"provider-model","choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}`)
	}))
	defer upstream.Close()
	input := model.ResourceEntryExport{Schema: 1, Revision: 1, GeneratedAt: time.Now().UTC(), Channels: []model.ResourceEntryChannel{{ID: 100000, Name: "Resource entry upstream", TypeCode: 1, BaseURL: upstream.URL, Enabled: true, Groups: []string{"default"}, KeyMode: "random", EndpointGeneration: "endpoint-1", Keys: []string{upstreamKey}, Resources: []model.ResourceEntryResource{{ModelName: "gpt-4o", UpstreamModel: "provider-model", RouteKey: "100000:gpt-4o", Enabled: true, Groups: []string{"default"}, EndpointTypes: []string{"openai"}, Generation: "resource-1"}}}}}
	input.Channels[0].TypeCode = provider
	if provider == 3 {
		input.Channels[0].APIVersion = "2024-10-21"
	}
	var mu sync.RWMutex
	var exportCalls atomic.Int32
	exportToken := strings.Repeat("export-token-", 3)
	resource := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		exportCalls.Add(1)
		if r.URL.Path != "/internal/catalog-entry/export" || r.Header.Get("Authorization") != "Bearer "+exportToken {
			t.Error("wrong export request")
		}
		mu.RLock()
		defer mu.RUnlock()
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": input})
	}))
	defer resource.Close()
	t.Setenv("RESOURCE_ENTRY_IMPORT_URL", resource.URL)
	t.Setenv("RESOURCE_ENTRY_IMPORT_TOKEN", exportToken)
	t.Setenv("RESOURCE_ENTRY_IMPORT_SOURCE", "primary")
	t.Setenv("RESOURCE_ENTRY_IMPORT_INTERVAL", "0")
	t.Setenv("RESOURCE_ENTRY_IMPORT_TIMEOUT", "5s")
	path := "/api/resource/entry-import"
	for _, method := range []string{"GET", "POST"} {
		if res := doRequest(env.base, method, path, "", map[string]any{}); res.Status != 401 {
			t.Fatalf("anonymous reached importer: %d", res.Status)
		}
		if res := doRequest(env.base, method, path, env.apiKey, map[string]any{}); res.Status != 401 {
			t.Fatalf("relay token reached importer: %d", res.Status)
		}
	}
	for _, role := range []int{common.RoleUser, common.RoleFinance, 99} {
		user := &model.User{Username: fmt.Sprintf("entry-role-%d", role), Role: role, Status: 1, AffCode: common.GenerateAffCode()}
		if err := model.CreateUser(user); err != nil {
			t.Fatal(err)
		}
		session := fixtureSession(t, user)
		t.Cleanup(func() { middleware.Sessions.Remove(session) })
		for _, method := range []string{"GET", "POST"} {
			if res := doRequest(env.base, method, path, session, map[string]any{}); res.Status != 403 {
				t.Fatalf("role %d reached importer: %d", role, res.Status)
			}
		}
	}
	if res := doRequest(env.base, "POST", path, env.session, map[string]any{"url": resource.URL}); res.Status != 400 {
		t.Fatal("request-selected export target accepted")
	}
	if exportCalls.Load() != 0 {
		t.Fatal("unauthorized or invalid requests contacted export service")
	}
	res := doRequest(env.base, "POST", path, env.session, map[string]any{})
	var imported struct {
		Data model.ResourceEntryImportReceipt `json:"data"`
	}
	if res.Status != 200 || json.Unmarshal([]byte(res.Body), &imported) != nil || imported.Data.Published || len(imported.Data.Bindings) != 1 {
		t.Fatalf("pull: %d %s", res.Status, res.Body)
	}
	for _, secret := range []string{exportToken, upstreamKey, upstream.URL} {
		if strings.Contains(res.Body, secret) {
			t.Fatal("import response leaked connection details")
		}
	}
	status := doRequest(env.base, "GET", path, env.session, nil)
	if status.Status != 200 || strings.Contains(status.Body, exportToken) || strings.Contains(status.Body, upstreamKey) {
		t.Fatalf("status: %d %s", status.Status, status.Body)
	}
	chat := map[string]any{"model": "gpt-4o", "messages": []map[string]string{{"role": "user", "content": "hello"}}, "max_tokens": 10}
	if res := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, chat); res.Status == 200 || upstreamCalls.Load() != 0 {
		t.Fatal("staged import reached upstream")
	}
	publish := func() {
		catalog, err := model.ReadResourceCatalog(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		instance := catalog.Snapshot.Instances[0]
		placement := catalog.Placements[instance.ID]
		placement.Enabled = true
		if _, err := model.SaveResourcePlacement(context.Background(), catalog.Revision, instance.ID, placement); err != nil {
			t.Fatal(err)
		}
		state, err := model.ReadResourcePublicationContext(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		payload := map[string]any{"expected_resource_revision": state.ResourceRevision, "expected_channel_revision": state.ChannelRevision, "expected_option_version": state.OptionVersion, "bindings": imported.Data.Bindings}
		preview := doRequest(env.base, "POST", "/api/resource/publication-preview", env.session, payload)
		var planned struct {
			Data model.ResourcePublicationPreview `json:"data"`
		}
		if preview.Status != 200 || json.Unmarshal([]byte(preview.Body), &planned) != nil || !planned.Data.Ready {
			t.Fatalf("preview: %d %s", preview.Status, preview.Body)
		}
		payload["review_digest"] = planned.Data.ReviewDigest
		if res := doRequest(env.base, "PUT", "/api/resource/publication", env.session, payload); res.Status != 200 {
			t.Fatalf("publish: %d %s", res.Status, res.Body)
		}
	}
	publish()
	if res := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, chat); res.Status != 200 || upstreamCalls.Load() != 1 {
		t.Fatalf("published relay: %d %s", res.Status, res.Body)
	}
	metricToken := strings.Repeat("metric-", 6)
	t.Setenv("METRIC_AUTHORIZATION", metricToken)
	probePath := "/api/channel/test/" + imported.Data.Bindings[0].GatewayChannelID + "?model=gpt-4o"
	if provider == 3 {
		probePath += "&protocol=OpenAI"
	}
	if res := doRequest(env.base, "GET", probePath, metricToken, nil); res.Status != 200 || !strings.Contains(res.Body, `"ok":true`) || upstreamCalls.Load() != 2 {
		t.Fatalf("imported model probe lost alias: %d %s", res.Status, res.Body)
	}
	if res := doRequest(env.base, "POST", path, env.session, map[string]any{}); res.Status != 200 || !strings.Contains(res.Body, `"duplicate":true`) {
		t.Fatalf("replay: %d %s", res.Status, res.Body)
	}
	finalCalls := int32(2)
	if provider == 3 {
		mu.Lock()
		input.Revision++
		input.Channels[0].APIVersion = "2025-04-01-preview"
		expectedVersion.Store("2025-04-01-preview")
		mu.Unlock()
		if res := doRequest(env.base, "POST", path, env.session, map[string]any{}); res.Status != 200 {
			t.Fatalf("version import: %s", res.Body)
		}
		if res := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, chat); res.Status == 200 || upstreamCalls.Load() != 2 {
			t.Fatal("version change retained old publication")
		}
		publish()
		if res := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, chat); res.Status != 200 {
			t.Fatalf("republish: %s", res.Body)
		}
		finalCalls = 3
	}

	mu.Lock()
	input.Revision++
	input.Channels = []model.ResourceEntryChannel{}
	mu.Unlock()
	if res := doRequest(env.base, "POST", path, env.session, map[string]any{}); res.Status != 200 {
		t.Fatalf("archive: %d %s", res.Status, res.Body)
	}
	if res := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, chat); res.Status == 200 || upstreamCalls.Load() != finalCalls {
		t.Fatal("archived import still reached upstream")
	}
	var audits int64
	if err := model.DB.Model(&model.AuditLog{}).Where("path = ? AND method = ? AND status = 200", path, "POST").Count(&audits).Error; err != nil || audits != int64(finalCalls+1) {
		t.Fatalf("import audit missing: %d %v", audits, err)
	}
}
