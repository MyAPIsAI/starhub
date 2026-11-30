package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"starhub/common"
	"starhub/internal/upstream"
	"starhub/model"
	"testing"
)

func TestChannelProtocolProbesUseSelectedFormatAndKeepSeparateResults(t *testing.T) {
	newTestDB(t)
	hits := 0
	failResponses := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/responses":
			if failResponses {
				w.WriteHeader(401)
				fmt.Fprint(w, `{"error":{"message":"fixture unauthorized"}}`)
				return
			}
			fmt.Fprint(w, `{"id":"resp-fixture","object":"response","status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"OK"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}`)
		case "/v1/messages":
			fmt.Fprint(w, `{"id":"msg-fixture","model":"fixture","stop_reason":"end_turn","type":"message","role":"assistant","content":[{"type":"text","text":"OK"}],"usage":{"input_tokens":1,"output_tokens":1}}`)
		case "/v1beta/models/fixture:generateContent":
			fmt.Fprint(w, `{"candidates":[{"content":{"parts":[{"text":"OK"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":1}}`)
		case "/v1/chat/completions":
			fmt.Fprint(w, `{"id":"chat-fixture","object":"chat.completion","model":"fixture","choices":[{"index":0,"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}`)
		default:
			t.Errorf("unexpected probe endpoint: %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	ch := &model.Channel{Name: "protocol-fixture", Type: 1, Key: "fixture", Models: "fixture", Group: "default", Status: 1, BaseURL: upstream.URL}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	for _, protocol := range []string{"OpenAI", "Anthropic", "Gemini", "Responses"} {
		result := call(TestChannel, testRequest{method: "POST", target: "/api/channel/test/" + itoa(ch.ID) + "?model=fixture&protocol=" + protocol, path: map[string]string{"id": itoa(ch.ID)}})
		var response channelTestResult
		decodeData(t, result, &response)
		if !response.OK || response.Protocol != protocol {
			t.Fatalf("%s failed: %s", protocol, result.Body)
		}
	}
	current, err := model.GetChannelByID(ch.ID)
	if err != nil || len(current.ProtocolProbes) != 4 {
		t.Fatalf("separate results missing: %+v %v", current, err)
	}
	failResponses = true
	result := call(TestChannel, testRequest{method: "POST", target: "/api/channel/test/" + itoa(ch.ID) + "?model=fixture&protocol=Responses", path: map[string]string{"id": itoa(ch.ID)}})
	var response channelTestResult
	decodeData(t, result, &response)
	current, _ = model.GetChannelByID(ch.ID)
	if response.OK || current.Status != 1 || !current.ProtocolProbes["OpenAI|fixture"].OK || current.ProtocolProbes["Responses|fixture"].OK {
		t.Fatal("protocol failure changed another protocol or global channel state")
	}
	if hits != 5 {
		t.Fatalf("unexpected upstream hits: %d", hits)
	}
	current.BaseURL = "http://changed.test"
	if err := model.UpdateChannel(current); err != nil {
		t.Fatal(err)
	}
	current, _ = model.GetChannelByID(ch.ID)
	if len(current.ProtocolProbes) != 0 {
		t.Fatal("connection changes retained stale probe results")
	}
}

func TestNativeChannelDiagnosticsNeverChangeAvailability(t *testing.T) {
	for _, protection := range []bool{false, true} {
		for _, initial := range []int{common.ChannelStatusEnabled, common.ChannelStatusAutoDisabled} {
			for _, multi := range []bool{false, true} {
				t.Run(fmt.Sprintf("protection=%t/status=%d/multi=%t", protection, initial, multi), func(t *testing.T) {
					newTestDB(t)
					previous := upstream.PolicyJSON()
					t.Cleanup(func() { _ = upstream.ApplyPolicy(previous) })
					if err := upstream.ApplyPolicy(fmt.Sprintf(`{"enabled":%t}`, protection)); err != nil {
						t.Fatal(err)
					}
					success := false
					server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
						w.Header().Set("Content-Type", "application/json")
						if !success {
							w.WriteHeader(403)
							fmt.Fprint(w, `{"error":{"message":"model-a not authorized"}}`)
							return
						}
						fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}`)
					}))
					defer server.Close()
					key := "fixture-key"
					if multi {
						key += "\nfixture-second-key"
					}
					ch := &model.Channel{Name: "native-diagnostic", Type: 1, Key: key, Models: "model-a,model-b", Group: "default", Status: initial, BaseURL: server.URL}
					if err := model.InsertChannel(ch); err != nil {
						t.Fatal(err)
					}
					for _, modelName := range []string{"model-a", "model-b"} {
						result := call(TestChannel, testRequest{method: "POST", target: "/test?model=" + modelName, path: map[string]string{"id": itoa(ch.ID)}})
						var response channelTestResult
						decodeData(t, result, &response)
						current, err := model.GetChannelByID(ch.ID)
						if err != nil || current.Status != initial || current.MultiKeyStatus != ch.MultiKeyStatus || response.Status != initial || response.Protocol != "OpenAI" || response.OK != success {
							t.Fatalf("manual probe changed availability or protocol: %+v %+v %v", response, current, err)
						}
						if probe, ok := current.ProtocolProbes["OpenAI|"+modelName]; !ok || probe.OK != success {
							t.Fatalf("missing per-model diagnostic: %+v", current.ProtocolProbes)
						}
						success = true
					}
				})
			}
		}
	}
}

func TestNativeChannelDiagnosticRejectsChangedConnection(t *testing.T) {
	newTestDB(t)
	var tested *model.Channel
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		current, err := model.GetChannelByID(tested.ID)
		if err == nil {
			current.BaseURL += "/changed"
			err = model.UpdateChannel(current)
		}
		if err != nil {
			t.Error(err)
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}]}`)
	}))
	defer server.Close()
	tested = &model.Channel{Name: "changed-diagnostic", Type: 1, Key: "fixture", Models: "fixture", Group: "default", Status: 1, BaseURL: server.URL}
	if err := model.InsertChannel(tested); err != nil {
		t.Fatal(err)
	}
	result := call(TestChannel, testRequest{method: "POST", target: "/test?model=fixture", path: map[string]string{"id": itoa(tested.ID)}})
	if result.Code != 409 {
		t.Fatalf("stale diagnostic accepted: %d %s", result.Code, result.Body)
	}
	current, _ := model.GetChannelByID(tested.ID)
	if len(current.ProtocolProbes) != 0 || current.Status != 1 {
		t.Fatalf("stale result changed current channel: %+v", current)
	}
}

func TestNativeChannelDiagnosticResolvesWireProtocol(t *testing.T) {
	for _, item := range []struct {
		kind              int
		mode, scope, want string
	}{
		{1, "", "", "OpenAI"}, {14, "", "", "Anthropic"}, {25, "", "", "Gemini"}, {15, "", "", "Bedrock"},
		{32, "", "catalog", "ArkCatalog"}, {32, "", "video_api", "ArkVideoTasks"}, {32, "image", "image", "Images"},
	} {
		if got := resolvedChannelProbeProtocol(&model.Channel{Type: item.kind}, "", item.mode, item.scope); got != item.want {
			t.Fatalf("incorrect native protocol: %+v %s", item, got)
		}
	}
}

func TestSkippedNativeProbeKeepsCompletedResult(t *testing.T) {
	newTestDB(t)
	previous := upstream.PolicyJSON()
	t.Cleanup(func() { _ = upstream.ApplyPolicy(previous) })
	if err := upstream.ApplyPolicy(`{"enabled":true}`); err != nil {
		t.Fatal(err)
	}
	hits := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}]}`)
	}))
	defer server.Close()
	ch := &model.Channel{Name: "review-skip", Type: 1, Key: "fixture", Models: "fixture", Group: "default", Status: 1, BaseURL: server.URL}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	request := testRequest{method: "POST", target: "/test?model=fixture", path: map[string]string{"id": itoa(ch.ID)}}
	var response channelTestResult
	decodeData(t, call(TestChannel, request), &response)
	if !response.OK {
		t.Fatalf("first probe failed: %+v", response)
	}
	identity := model.UpstreamIdentity(ch, "fixture", "fixture")
	identity.Capability = "chat"
	lease, err := upstream.ClaimCheck(model.DB, identity, upstream.CurrentPolicy())
	if err != nil || lease == "" {
		t.Fatalf("claim: %s %v", lease, err)
	}
	defer upstream.ReleaseCheck(model.DB, lease)
	decodeData(t, call(TestChannel, request), &response)
	current, _ := model.GetChannelByID(ch.ID)
	result := current.ProtocolProbes["OpenAI|fixture"]
	t.Logf("upstream hits=%d response=%+v saved=%+v", hits, response, result)
	if !result.OK {
		t.Fatal("skipped test overwrote the completed successful wire test")
	}
}

func TestSkippedFirstProbeDoesNotCreateWireHistory(t *testing.T) {
	newTestDB(t)
	previous := upstream.PolicyJSON()
	t.Cleanup(func() { _ = upstream.ApplyPolicy(previous) })
	if err := upstream.ApplyPolicy(`{"enabled":true}`); err != nil {
		t.Fatal(err)
	}
	ch := &model.Channel{Name: "skip-first", Type: 1, Key: "fixture", Models: "fixture", Group: "default", Status: 1, BaseURL: "http://127.0.0.1:1"}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	identity := model.UpstreamIdentity(ch, "fixture", "fixture")
	identity.Capability = "chat"
	lease, err := upstream.ClaimCheck(model.DB, identity, upstream.CurrentPolicy())
	if err != nil || lease == "" {
		t.Fatalf("claim: %s %v", lease, err)
	}
	request := testRequest{method: "POST", target: "/test?model=fixture&protocol=OpenAI", path: map[string]string{"id": itoa(ch.ID)}}
	var response channelTestResult
	decodeData(t, call(TestChannel, request), &response)
	current, _ := model.GetChannelByID(ch.ID)
	if response.Scope != "protected_skip" || len(current.ProtocolProbes) != 0 {
		t.Fatalf("skip created a wire result: %+v %+v", response, current.ProtocolProbes)
	}
	if err := upstream.ReleaseCheck(model.DB, lease); err != nil {
		t.Fatal(err)
	}
	decodeData(t, call(TestChannel, request), &response)
	current, _ = model.GetChannelByID(ch.ID)
	original, ok := current.ProtocolProbes["OpenAI|fixture"]
	if !ok || original.OK || original.Scope == "protected_skip" || original.HTTPStatus != 0 {
		t.Fatalf("network failure was discarded: %+v", current.ProtocolProbes)
	}
	lease, err = upstream.ClaimCheck(model.DB, identity, upstream.CurrentPolicy())
	if err != nil || lease == "" {
		t.Fatalf("claim: %s %v", lease, err)
	}
	defer upstream.ReleaseCheck(model.DB, lease)
	decodeData(t, call(TestChannel, request), &response)
	current, _ = model.GetChannelByID(ch.ID)
	if current.ProtocolProbes["OpenAI|fixture"] != original || current.Status != 1 {
		t.Fatal("skip replaced failed result or changed availability")
	}
}
