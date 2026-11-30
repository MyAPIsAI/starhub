package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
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
