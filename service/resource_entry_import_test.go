package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"starhub/config"
	"starhub/model"
)

func entryServiceExport() model.ResourceEntryExport {
	return model.ResourceEntryExport{Schema: 1, Revision: 1, GeneratedAt: time.Now().UTC(), Channels: []model.ResourceEntryChannel{{ID: 100000, Name: "Managed source", TypeCode: 1, BaseURL: "https://provider.invalid", Enabled: true, Groups: []string{"default"}, KeyMode: "random", EndpointGeneration: "endpoint-1", Keys: []string{"private-upstream-key"}, Resources: []model.ResourceEntryResource{{ModelName: "alpha", UpstreamModel: "alpha", RouteKey: "100000:alpha", Enabled: true, Groups: []string{"default"}, EndpointTypes: []string{"openai"}, Generation: "resource-1"}}}}}
}

func configureEntryPull(t *testing.T, url string) {
	t.Helper()
	t.Setenv("RESOURCE_ENTRY_IMPORT_URL", url)
	t.Setenv("RESOURCE_ENTRY_IMPORT_TOKEN", strings.Repeat("e", 32))
	t.Setenv("RESOURCE_ENTRY_IMPORT_SOURCE", "primary")
	t.Setenv("RESOURCE_ENTRY_IMPORT_INTERVAL", "0")
	t.Setenv("RESOURCE_ENTRY_IMPORT_TIMEOUT", "5s")
}

func TestResourceEntryPullStableAndUnstableExports(t *testing.T) {
	resourceTestDB(t)
	input := entryServiceExport()
	var calls atomic.Int32
	var unstable atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := calls.Add(1)
		if r.Method != http.MethodGet || r.URL.Path != "/internal/catalog-entry/export" || r.Header.Get("Authorization") != "Bearer "+strings.Repeat("e", 32) {
			t.Error("invalid export request")
		}
		current := input
		current.GeneratedAt = time.Now().UTC()
		if unstable.Load() && n%2 == 0 {
			current.Revision++
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": current})
	}))
	defer server.Close()
	configureEntryPull(t, server.URL)
	unstable.Store(true)
	if _, err := PullResourceEntries(context.Background()); !errors.Is(err, ErrResourceEntryExportUnavailable) {
		t.Fatalf("unstable export accepted: %v", err)
	}
	status, err := model.ReadResourceEntryImportStatus(context.Background())
	if err != nil || status.ImportedAt != 0 {
		t.Fatal("unstable export wrote database")
	}
	unstable.Store(false)
	receipt, err := PullResourceEntries(context.Background())
	if err != nil || receipt.Published || len(receipt.Bindings) != 1 {
		t.Fatalf("stable pull failed: %+v %v", receipt, err)
	}
	if calls.Load() != 4 {
		t.Fatal("pull did not require two observations")
	}
}

func TestResourceEntryFetchRejectsUnsafeResponsesWithoutLeakingSecrets(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
	}{
		{"http error", 500, `{"error":"private-upstream-key"}`},
		{"malformed", 200, `{"success":true,"data":"private-upstream-key"}`},
		{"missing data", 200, `{"success":true}`},
		{"failure", 200, `{"success":false,"message":"private-upstream-key"}`},
		{"unknown field", 200, `{"success":true,"data":{"schema":1,"newSecretOption":"private-upstream-key"}}`},
		{"trailing document", 200, `{"success":true,"data":{}} {}`},
		{"oversized", 200, strings.Repeat(" ", 8<<20) + "x"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(tc.status); fmt.Fprint(w, tc.body) }))
			defer server.Close()
			_, err := fetchResourceEntryExport(context.Background(), config.ResourceEntryImport{BaseURL: server.URL, Token: strings.Repeat("e", 32), Timeout: time.Second})
			if !errors.Is(err, ErrResourceEntryExportUnavailable) || strings.Contains(err.Error(), "private-upstream-key") {
				t.Fatalf("unsafe response error: %v", err)
			}
		})
	}
	var followed atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { followed.Add(1) }))
	defer target.Close()
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, target.URL, 302) }))
	defer origin.Close()
	if _, err := fetchResourceEntryExport(context.Background(), config.ResourceEntryImport{BaseURL: origin.URL, Token: strings.Repeat("e", 32), Timeout: time.Second}); !errors.Is(err, ErrResourceEntryExportUnavailable) || followed.Load() != 0 {
		t.Fatal("redirect followed with export credentials")
	}
}

func TestResourceEntryPullCancellationAndDisabledWorker(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	configureEntryPull(t, "http://127.0.0.1:1")
	if _, err := PullResourceEntries(ctx); !errors.Is(err, ErrResourceEntryExportUnavailable) {
		t.Fatalf("cancellation not respected: %v", err)
	}
	done := make(chan struct{})
	go func() { RunResourceEntryImports(context.Background()); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("manual-only configuration started a worker")
	}
}
