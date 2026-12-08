package controller

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
	"starhub/internal/traffic"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
	"starhub/service"
)

func TestImportedVideoTrafficUsesProviderAliasAndPinsPolling(t *testing.T) {
	newTestDB(t)
	ctx := context.Background()
	input := model.ResourceEntryExport{Schema: 1, Revision: 1, GeneratedAt: time.Now().UTC()}
	var submits, polls [2]atomic.Int32
	for i := range 2 {
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if r.Header.Get("Authorization") != fmt.Sprintf("Bearer video-key-%d", i) {
				t.Error("task credential changed")
			}
			switch {
			case r.Method == http.MethodPost && r.URL.Path == "/v1/videos":
				var body dto.TaskRequest
				if json.NewDecoder(r.Body).Decode(&body) != nil || body.Model != fmt.Sprintf("provider-video-%d", i) {
					t.Error("public video alias reached upstream")
				}
				submits[i].Add(1)
				fmt.Fprintf(w, `{"id":"video-%d","status":"queued"}`, i)
			case r.Method == http.MethodGet && r.URL.Path == fmt.Sprintf("/v1/videos/video-%d", i):
				polls[i].Add(1)
				fmt.Fprint(w, `{"status":"completed","seconds":4,"video":{"url":"https://example.test/video.mp4"}}`)
			default:
				http.Error(w, "unexpected task route", http.StatusNotFound)
			}
		}))
		t.Cleanup(upstream.Close)
		input.Channels = append(input.Channels, model.ResourceEntryChannel{
			ID: int64(100 + i), Name: fmt.Sprintf("video-%d", i), TypeCode: 1, BaseURL: upstream.URL,
			Enabled: true, Groups: []string{"default"}, KeyMode: "polling", Keys: []string{fmt.Sprintf("video-key-%d", i)},
			EndpointGeneration: fmt.Sprintf("endpoint-%d", i), Resources: []model.ResourceEntryResource{{
				ModelName: "public-video", UpstreamModel: fmt.Sprintf("provider-video-%d", i), RouteKey: fmt.Sprintf("%d:public-video", 100+i),
				Enabled: true, Groups: []string{"default"}, EndpointTypes: []string{"video-generation"}, Generation: fmt.Sprintf("resource-%d", i),
			}},
		})
	}
	receipt, err := model.ImportResourceEntries(ctx, "video-test", input, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := model.ReadResourceCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, instance := range catalog.Snapshot.Instances {
		placement := catalog.Placements[instance.ID]
		placement.Enabled = true
		catalog, err = model.SaveResourcePlacement(ctx, catalog.Revision, instance.ID, placement)
		if err != nil {
			t.Fatal(err)
		}
	}
	state, err := model.ReadResourcePublicationContext(ctx)
	if err != nil {
		t.Fatal(err)
	}
	expected := model.ResourcePublicationPrecondition{ResourceRevision: state.ResourceRevision, ChannelRevision: state.ChannelRevision, OptionVersion: state.OptionVersion}
	preview, err := model.PreviewResourcePublication(ctx, expected, receipt.Bindings)
	if err != nil || !preview.Ready {
		t.Fatalf("video publication blocked: %+v %v", preview, err)
	}
	if _, err := model.PublishResourceGateway(ctx, expected, receipt.Bindings, preview.ReviewDigest, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := model.SaveOption("model_price", `{"public-video":0.01}`, 1); err != nil {
		t.Fatal(err)
	}
	setWeights := func(first, second int64) {
		t.Helper()
		snapshot, err := model.ReadTrafficConfiguration(ctx)
		if err != nil || len(snapshot.Candidates) != 2 {
			t.Fatalf("video candidates missing: %+v %v", snapshot, err)
		}
		rule := traffic.Rule{Model: "public-video", Group: "default", Enabled: true, Channels: []traffic.ChannelWeight{}}
		for i, binding := range receipt.Bindings {
			id, _ := strconv.ParseInt(binding.GatewayChannelID, 10, 64)
			weight := first
			if i == 1 {
				weight = second
			}
			rule.Channels = append(rule.Channels, traffic.ChannelWeight{ChannelID: id, Weight: weight})
		}
		if _, err := model.SaveTrafficRule(ctx, rule, false, 1, snapshot.Version, snapshot.ChannelRevision); err != nil {
			t.Fatal(err)
		}
		if err := model.LoadOptionsToSettings(); err != nil {
			t.Fatal(err)
		}
	}
	setWeights(1, 0)
	user := newUser(t, "video-traffic", common.RoleUser, 1000000)
	token := mustToken(t, user.ID, 1000000)
	handler := middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo)))
	var tasks []*model.Task
	for i := range 2 {
		request := httptest.NewRequest(http.MethodPost, "/v1/video/generations", strings.NewReader(`{"model":"public-video","prompt":"a cat","seconds":4,"n":1}`))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		var submitted dto.TaskSubmitResponse
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &submitted) != nil {
			t.Fatalf("video submission failed: %d %s", response.Code, response.Body)
		}
		id, _ := strconv.ParseInt(submitted.ID, 10, 64)
		task, err := model.GetTaskByID(id)
		if err != nil || task.Model != "public-video" || task.RequestedModel != "public-video" || strconv.FormatInt(task.ChannelID, 10) != receipt.Bindings[i].GatewayChannelID {
			t.Fatalf("video traffic or public attribution changed: %+v %v", task, err)
		}
		tasks = append(tasks, task)
		setWeights(0, 1)
	}
	for _, task := range tasks {
		if _, err := service.PollTask(ctx, task); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 2 {
		if submits[i].Load() != 1 || polls[i].Load() != 1 {
			t.Fatalf("weight change migrated or repeated a task: %d %d", submits[i].Load(), polls[i].Load())
		}
	}
}
