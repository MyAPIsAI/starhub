package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"starhub/common"
	"starhub/model"
	"starhub/service"
)

type mediaProbeTransport struct{ handler http.HandlerFunc }

func (transport mediaProbeTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	recorder := httptest.NewRecorder()
	transport.handler(recorder, request)
	response := recorder.Result()
	response.Request = request
	return response, nil
}

// Keep these protocol regressions independent of local socket permissions.
func useMediaProbeTransport(t *testing.T, handler http.HandlerFunc) {
	t.Helper()
	previous := http.DefaultTransport
	http.DefaultTransport = mediaProbeTransport{handler: handler}
	t.Cleanup(func() { http.DefaultTransport = previous })
}

func TestCompatibleVideoConnectivityNeverUsesChat(t *testing.T) {
	newTestDB(t)
	const name = "doubao-seedance-2.0"
	calls := 0
	useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Method != http.MethodGet || r.URL.Path != "/v1/models" || r.Header.Get("Authorization") != "Bearer fixture" {
			t.Errorf("video connectivity used an inference endpoint: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(500)
			return
		}
		fmt.Fprint(w, `{"data":[{"id":"doubao-seedance-2.0"}]}`)
	})
	ch := &model.Channel{Name: "compatible-video", Type: 1, Key: "fixture", Models: name, Status: 1, BaseURL: "https://media-probe.invalid"}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	for _, protocol := range []string{"OpenAI", "Responses", "Anthropic", "Gemini", "", "VideoTasks"} {
		var result channelTestResult
		decodeData(t, call(TestChannel, testRequest{method: "POST", target: "/test?model=" + name + "&protocol=" + protocol, path: map[string]string{"id": itoa(ch.ID)}}), &result)
		if protocol != "" && protocol != "VideoTasks" {
			if result.OK || result.Code != "video_probe_protocol_required" || calls != 0 {
				t.Fatalf("video model reached a chat protocol: %+v calls=%d", result, calls)
			}
			continue
		}
		if !result.OK || result.Scope != "catalog" || result.Protocol != "OpenAIModels" || result.Code != "video_model_catalog_only" {
			t.Fatalf("catalog access was not identified precisely: %+v", result)
		}
	}
	current, _ := model.GetChannelByID(ch.ID)
	if calls != 2 || current.Status != 1 || !current.ProtocolProbes["OpenAIModels|"+name].OK || current.ProtocolProbes["OpenAI|"+name].OK {
		t.Fatal("video check changed health or conflated catalog and chat results")
	}
}

func TestArkVideoTaskProtocolUsesReadOnlyTaskAPI(t *testing.T) {
	newTestDB(t)
	calls := 0
	useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Method != "GET" || r.URL.Path != "/api/v3/contents/generations/tasks" || r.URL.Query().Get("page_size") != "1" {
			t.Errorf("Ark video protocol used an inference endpoint: %s %s", r.Method, r.URL.Path)
		}
		fmt.Fprint(w, `{"items":[],"total":0}`)
	})
	ch := &model.Channel{Name: "ark-read-only-video", Type: 32, Key: "video-key", Models: "doubao-seedance-2.0", Status: 1, BaseURL: "https://media-probe.invalid"}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	var result channelTestResult
	decodeData(t, call(TestChannel, testRequest{method: "POST", target: "/test?protocol=VideoTasks", path: map[string]string{"id": itoa(ch.ID)}}), &result)
	if !result.OK || result.Scope != "video_api" || result.Protocol != "ArkVideoTasks" || calls != 1 {
		t.Fatalf("Ark video check did not keep its native task API: %+v calls=%d", result, calls)
	}
}

func TestCompatibleChannelVideoProbeLifecycle(t *testing.T) {
	for _, protocol := range []string{"VideoTasks", "OpenAIVideos"} {
		t.Run(protocol, func(t *testing.T) {
			newTestDB(t)
			admin := newUser(t, "compatible-probe-admin", common.RoleAdmin, 1000000)
			const name = "doubao-seedance-2.0"
			path := "/v1/video/generations"
			if protocol == "OpenAIVideos" {
				path = "/v1/videos"
			}
			submits, polls := 0, 0
			useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer video-key" {
					t.Error("video test used the wrong credential")
				}
				switch {
				case r.Method == "POST" && r.URL.Path == path:
					submits++
					var request struct {
						Model, Size string
						Seconds     json.RawMessage
						N           *int
					}
					seconds := "4"
					if protocol == "OpenAIVideos" {
						seconds = `"4"`
					}
					if err := json.NewDecoder(r.Body).Decode(&request); err != nil || request.Model != name || request.Size != "1280x720" || string(request.Seconds) != seconds || (protocol == "VideoTasks" && (request.N == nil || *request.N != 1)) || (protocol == "OpenAIVideos" && request.N != nil) {
						t.Errorf("unexpected video test body: %+v %v", request, err)
					}
					var count int64
					model.DB.Model(&model.Task{}).Where("platform = ? AND status = ?", model.ArkVideoProbePlatform, model.TaskStatusSubmitting).Count(&count)
					if count != 1 {
						t.Error("paid test was not durable before submission")
					}
					fmt.Fprint(w, `{"id":"video-fixture","status":"submitted"}`)
				case r.Method == "GET" && r.URL.Path == path+"/video-fixture":
					polls++
					if protocol == "VideoTasks" {
						fmt.Fprint(w, `{"id":"video-fixture","status":"succeeded","video_url":"https://example.test/probe.mp4","outputs":["https://example.test/probe.mp4"]}`)
					} else {
						fmt.Fprint(w, `{"id":"video-fixture","status":"completed","seconds":"4","video":{"url":"https://example.test/probe.mp4"}}`)
					}
				default:
					t.Errorf("wrong video endpoint: %s %s", r.Method, r.URL.Path)
					w.WriteHeader(500)
				}
			})
			ch := &model.Channel{Name: "compatible-generation", Type: 1, Key: "disabled\nvideo-key", MultiKeyStatus: "2,1", Models: name, Status: 1, BaseURL: "https://media-probe.invalid"}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			submit := func(selected string) *httptest.ResponseRecorder {
				body, _ := json.Marshal(map[string]any{"model": name, "prompt": "A red ball", "protocol": selected, "request_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "confirm_upstream_charge": true})
				return call(SubmitChannelVideoTest, testRequest{method: "POST", target: "/test", path: map[string]string{"id": itoa(ch.ID)}, body: string(body), userID: admin.ID, role: common.RoleAdmin})
			}
			var first, repeated struct {
				ID       int64  `json:"id"`
				Status   string `json:"status"`
				VideoURL string `json:"video_url"`
			}
			expectError(t, submit("OpenAI"), 400, "video_probe_invalid_request")
			if submits != 0 {
				t.Fatal("invalid video protocol submitted a paid task")
			}
			decodeData(t, submit(protocol), &first)
			decodeData(t, submit(protocol), &repeated)
			if submits != 1 || first.ID != repeated.ID {
				t.Fatal("repeated confirmation duplicated the paid task")
			}
			legacyTask, _ := model.GetTaskByID(first.ID)
			var legacyFields map[string]json.RawMessage
			_ = json.Unmarshal([]byte(legacyTask.RequestMeta), &legacyFields)
			delete(legacyFields, "_probe")
			legacyMeta, _ := json.Marshal(legacyFields)
			if err := model.DB.Model(legacyTask).UpdateColumn("request_meta", string(legacyMeta)).Error; err != nil {
				t.Fatal(err)
			}
			decodeData(t, submit(protocol), &repeated)
			if submits != 1 || first.ID != repeated.ID {
				t.Fatal("replaying a legacy confirmation duplicated the paid task")
			}
			other := "OpenAIVideos"
			if protocol == other {
				other = "VideoTasks"
			}
			expectError(t, submit(other), 400, "video_probe_request_conflict")
			task, err := model.GetTaskByID(first.ID)
			if err != nil || task.Protocol != protocol || task.KeyIndex != 1 || task.Quota != 0 {
				t.Fatalf("video protocol or credential was not frozen: %+v %v", task, err)
			}
			if _, err := service.PollTask(t.Context(), task); err != nil {
				t.Fatal(err)
			}
			decodeData(t, call(GetChannelVideoTest, testRequest{method: "GET", target: "/test", path: map[string]string{"id": itoa(ch.ID)}}), &repeated)
			if repeated.Status != "succeeded" || repeated.VideoURL != "https://example.test/probe.mp4" || polls != 1 {
				t.Fatalf("video preview did not survive reload: %+v", repeated)
			}
			after, _ := model.GetUserByID(admin.ID)
			current, _ := model.GetChannelByID(ch.ID)
			if after.Quota != admin.Quota || current.UsedQuota != 0 || current.Status != 1 || current.MultiKeyStatus != "2,1" {
				t.Fatal("media diagnostic affected customer billing or channel availability")
			}
		})
	}
}

func TestCompatibleChannelImageProbePersists(t *testing.T) {
	newTestDB(t)
	calls := 0
	useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if r.Method != "POST" || r.URL.Path != "/v1/images/generations" || body["model"] != "gpt-image-1" || body["size"] != "1024x1024" || body["n"] != float64(1) || body["response_format"] != nil {
			t.Errorf("unexpected image generation request: %s %s %+v", r.Method, r.URL.Path, body)
		}
		fmt.Fprint(w, `{"data":[{"url":"https://example.test/image.png"}]}`)
	})
	ch := &model.Channel{Name: "compatible-image", Type: 1, Key: "image-key", Models: "gpt-image-1", Status: 1, BaseURL: "https://media-probe.invalid"}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	var result channelTestResult
	decodeData(t, call(TestChannel, testRequest{method: "POST", target: "/test?model=gpt-image-1&mode=image", path: map[string]string{"id": itoa(ch.ID)}}), &result)
	if !result.OK || result.Protocol != "Images" || result.ImageURL != "https://example.test/image.png" {
		t.Fatalf("compatible image generation failed: %+v", result)
	}
	decodeData(t, call(GetChannelImageTest, testRequest{method: "GET", target: "/test", path: map[string]string{"id": itoa(ch.ID)}}), &result)
	if !result.OK || result.ImageURL != "https://example.test/image.png" || calls != 1 {
		t.Fatal("viewing an image result lost the preview or resubmitted generation")
	}
}
