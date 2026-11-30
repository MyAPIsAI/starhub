package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/model"
)

func TestReportDirectoryReceptionPublicationRelayAndLedger(t *testing.T) {
	env := setupRelayApp(t)
	serviceKey := strings.Repeat("d", 32)
	t.Setenv("METRIC_AUTHORIZATION", serviceKey)
	now := time.Now().UTC()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer local-only" {
			t.Error("wrong upstream credential")
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"choices":[{"message":{"content":"fixture"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2}}`)
	}))
	defer upstream.Close()
	ch := &model.Channel{Name: "Directory fixture", Models: "gpt-4o", Group: "default", Status: common.ChannelStatusEnabled, Type: 1, BaseURL: upstream.URL, Key: "local-only"}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	if result := doRequest(env.base, "PUT", "/api/option/pricing", env.session, map[string]any{"expected_version": 0, "options": []model.Option{{Key: "model_ratio", Value: `{"gpt-4o":2}`}, {Key: "completion_ratio", Value: `{"gpt-4o":2}`}}}); result.Status != 200 {
		t.Fatal(result)
	}
	id := strconv.FormatInt(ch.ID, 10)
	snapshot := model.ResourceSnapshot{ID: "directory-wire-1", Sequence: 1, Source: "local-resource-platform", PublishedAt: now.Format(time.RFC3339Nano), Channels: []model.ResourceChannel{{ID: id, Name: "Directory fixture", Enabled: true}}, Instances: []model.ResourceInstance{{ID: "resource-wire-1", ChannelID: id, UpstreamModel: "gpt-4o", CanonicalModel: "gpt-4o", Protocols: []string{"OpenAI"}, Capabilities: []string{"text"}, ContextLength: 128000, Status: "available"}}}
	push := model.ResourceDirectoryPush{Schema: model.ResourceDirectorySchema, Source: snapshot.Source, Snapshot: snapshot}
	push.Checksum = push.ContentChecksum()
	path := "/api/resource-platform/inventory/snapshots"
	if result := doRequest(env.base, "POST", path, env.apiKey, push); result.Status != 401 {
		t.Fatalf("customer key accepted as service identity: %+v", result)
	}
	invalid := map[string]any{"schema": push.Schema, "source": push.Source, "checksum": push.Checksum, "snapshot": push.Snapshot, "key": "must-not-store"}
	if result := doRequest(env.base, "POST", path, serviceKey, invalid); result.Status != 400 {
		t.Fatalf("unknown credential field accepted: %+v", result)
	}
	if result := doRequest(env.base, "POST", path, serviceKey, push); result.Status != 200 {
		t.Fatal(result)
	}
	ctx := context.Background()
	catalog, err := model.ReadResourceCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if catalog.Placements["resource-wire-1"].Enabled {
		t.Fatal("import granted access")
	}
	name := "gpt-4o"
	if _, err = model.SaveResourcePlacement(ctx, catalog.Revision, "resource-wire-1", model.ResourcePlacement{ModelID: &name, GroupIDs: []string{"default"}, Enabled: true}); err != nil {
		t.Fatal(err)
	}
	state, err := model.ReadResourcePublicationContext(ctx)
	if err != nil {
		t.Fatal(err)
	}
	expected := model.ResourcePublicationPrecondition{ResourceRevision: state.ResourceRevision, ChannelRevision: state.ChannelRevision, OptionVersion: state.OptionVersion}
	bindings := []model.ResourceChannelBinding{{SourceChannelID: id, GatewayChannelID: id}}
	plan, err := model.PreviewResourcePublication(ctx, expected, bindings)
	if err != nil || !plan.Ready {
		t.Fatalf("publication preview: %+v %v", plan, err)
	}
	ack, err := model.PublishResourceGateway(ctx, expected, bindings, plan.ReviewDigest, env.rootID)
	if err != nil {
		t.Fatal(err)
	}
	routing := model.RouteSnapshot{SnapshotVersion: "routing-wire-1", ScoreAlgorithmVersion: "five-dimension-v1", RatingAlgorithmVersion: "un-in-v1", PublishedAt: now, Items: []json.RawMessage{}}
	routing.Checksum = routing.PolicyChecksum()
	if result := doRequest(env.base, "POST", "/api/metric/runtime/summary", serviceKey, map[string]any{"route_snapshot": routing}); result.Status != 200 {
		t.Fatal(result)
	}
	result := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, map[string]any{"model": "gpt-4o", "messages": []map[string]string{{"role": "user", "content": "hello"}}, "max_tokens": 16})
	if result.Status != 200 {
		t.Fatalf("published directory relay: %+v", result)
	}
	logs, count, err := model.ListLogs(env.rootID, 1, 10, "")
	if err != nil || count != 1 || logs[0].Quota <= 0 || logs[0].Status != 1 {
		t.Fatalf("missing billed request: %+v %d %v", logs, count, err)
	}
	var trace struct {
		Attempts []model.RoutingTraceAttempt `json:"attempts"`
	}
	if json.Unmarshal([]byte(logs[0].RoutingEvidence), &trace) != nil || len(trace.Attempts) != 1 {
		t.Fatalf("missing durable trace: %s", logs[0].RoutingEvidence)
	}
	attempt := trace.Attempts[0]
	if attempt.PublicationID != ack.PublicationID || !attempt.Sent || len(attempt.Sources) != 1 || attempt.Sources[0].SnapshotID != snapshot.ID || attempt.Sources[0].ResourceID != "resource-wire-1" {
		t.Fatalf("directory publication attribution lost: %+v", attempt)
	}
	if err := model.VerifyMoneyLedger(env.rootID); err != nil {
		t.Fatal(err)
	}
}
