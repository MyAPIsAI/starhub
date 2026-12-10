package controller

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"image"
	"image/png"
	"net/http"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"starhub/model"
	"starhub/service"
)

func TestMediaHintsPersistAndReadOnlyChecksUseCatalog(t *testing.T) {
	for _, item := range []struct{ name, hint, protocol, wrongCode string }{
		{"custom-image", "ImageGeneration", "ImageModels", "image_probe_protocol_required"},
		{"custom-video", "VideoGeneration", "VideoTasks", "video_probe_protocol_required"},
	} {
		t.Run(item.name, func(t *testing.T) {
			newTestDB(t)
			ch := &model.Channel{Name: "media-hint", Type: 1, Models: item.name, Key: "fixture-key", BaseURL: "https://media.invalid", Status: 1, ModelCapabilities: map[string]string{item.name: item.hint}}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			ch, _ = model.GetChannelByID(ch.ID)
			if ch.ModelCapabilities[item.name] != item.hint {
				t.Fatal("media hint was lost")
			}
			hits := 0
			useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) {
				hits++
				if r.Method != "GET" || r.URL.Path != "/v1/models" {
					t.Errorf("paid or wrong probe: %s %s", r.Method, r.URL.Path)
				}
				fmt.Fprintf(w, `{"data":[{"id":%q}]}`, item.name)
			})
			var result channelTestResult
			request := testRequest{method: "POST", target: "/test?model=" + item.name + "&protocol=OpenAI", path: map[string]string{"id": itoa(ch.ID)}}
			decodeData(t, call(TestChannel, request), &result)
			if hits != 0 || result.Code != item.wrongCode {
				t.Fatalf("media model used chat: %+v", result)
			}
			request.target = "/test?model=" + item.name + "&protocol=" + item.protocol
			decodeData(t, call(TestChannel, request), &result)
			if !result.OK || result.Scope != "catalog" || result.Protocol != "OpenAIModels" || hits != 1 {
				t.Fatalf("bad read-only result: %+v", result)
			}
			ch, _ = model.GetChannelByID(ch.ID)
			ch.ModelCapabilities[item.name] = "LLM"
			if err := model.UpdateChannel(ch); err != nil {
				t.Fatal(err)
			}
			ch, _ = model.GetChannelByID(ch.ID)
			if len(ch.ProtocolProbes) != 0 {
				t.Fatal("capability changes retained stale probes")
			}
		})
	}
}

func TestImageProbePreviewBoundsAndRestoration(t *testing.T) {
	var normal bytes.Buffer
	if err := png.Encode(&normal, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	hugePixels := append([]byte(nil), normal.Bytes()...)
	binary.BigEndian.PutUint32(hugePixels[16:20], 10000)
	binary.BigEndian.PutUint32(hugePixels[20:24], 10000)
	binary.BigEndian.PutUint32(hugePixels[29:33], crc32.ChecksumIEEE(hugePixels[12:29]))
	large := image.NewRGBA(image.Rect(0, 0, 1100, 1100))
	state := uint32(1)
	for i := range large.Pix {
		state ^= state << 13
		state ^= state >> 17
		state ^= state << 5
		large.Pix[i] = byte(state)
	}
	var largePNG bytes.Buffer
	if err := png.Encode(&largePNG, large); err != nil {
		t.Fatal(err)
	}
	encoded := func(data []byte) string {
		raw, _ := json.Marshal(map[string]any{"data": []map[string]string{{"b64_json": base64.StdEncoding.EncodeToString(data)}}})
		return string(raw)
	}
	for _, tc := range []struct {
		name, body, preview, restored string
		ok                            bool
	}{
		{"inline", encoded(normal.Bytes()), "inline", "not_saved", true},
		{"large", encoded(largePNG.Bytes()), "too_large", "too_large", true},
		{"pixels", encoded(hugePixels), "too_large", "too_large", true},
		{"receive-limit", strings.Repeat("x", (16<<20)+1), "response_limit", "response_limit", false},
		{"truncated", `{"data":[{"b64_json":"AA`, "", "", false},
		{"invalid-base64", `{"data":[{"b64_json":"%%%"}]}`, "", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			ch := &model.Channel{Name: "image-bound", Type: 1, Models: "gpt-image-2", Key: "fixture-key", BaseURL: "https://media.invalid", Status: 1}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			hits := 0
			useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) { hits++; fmt.Fprint(w, tc.body) })
			var result channelTestResult
			decodeData(t, call(TestChannel, testRequest{method: "POST", target: "/test?mode=image&model=gpt-image-2", path: map[string]string{"id": itoa(ch.ID)}}), &result)
			if result.OK != tc.ok || result.PreviewStatus != tc.preview || (!tc.ok && result.Code != "image_probe_result_uncertain") {
				t.Fatalf("incorrect image outcome: %+v", result)
			}
			if (tc.preview == "inline") != (result.ImageData != "") {
				t.Fatal("incorrect inline preview")
			}
			var saved model.ChannelImageProbe
			if err := model.DB.First(&saved, "channel_id = ?", ch.ID).Error; err != nil {
				t.Fatal(err)
			}
			if saved.PreviewStatus != tc.restored || strings.Contains(saved.PreviewURL, "base64") || (tc.ok && saved.Images != 1) {
				t.Fatalf("image body or counters persisted incorrectly: %+v", saved)
			}
			result = channelTestResult{}
			decodeData(t, call(GetChannelImageTest, testRequest{method: "GET", target: "/test", path: map[string]string{"id": itoa(ch.ID)}}), &result)
			if result.OK != tc.ok || result.ImageData != "" || result.PreviewStatus != tc.restored || hits != 1 {
				t.Fatal("restoring an image changed the outcome or generated it again")
			}
		})
	}
}

func TestVideoProbePollingPausesAndRecoversOriginalTask(t *testing.T) {
	newTestDB(t)
	ch := &model.Channel{Name: "video-recovery", Type: 1, Models: "sora-2", Key: "fixture-key", BaseURL: "https://media.invalid", Status: 1}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	good := false
	submits, polls := 0, 0
	useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			submits++
			fmt.Fprint(w, `{"id":"same-task"}`)
			return
		}
		polls++
		if !good {
			fmt.Fprint(w, `{"status":"unknown"}`)
			return
		}
		fmt.Fprint(w, `{"id":"same-task","status":"completed","seconds":"4"}`)
	})
	task, err := service.SubmitChannelVideoProbe(t.Context(), ch, 1, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "sora-2", "fixture")
	if err != nil {
		t.Fatal(err)
	}
	for range 5 {
		task, err = service.PollChannelVideoProbe(t.Context(), task, true)
		if err != nil {
			t.Fatal(err)
		}
	}
	if task.Status != "submitted" || !model.VideoProbePollingState(task).Paused {
		t.Fatalf("query failure changed generation state: %+v", task)
	}
	if _, err := service.PollChannelVideoProbe(t.Context(), task); err != nil || polls != 5 {
		t.Fatal("paused poll still called upstream")
	}
	_, err = service.SubmitChannelVideoProbe(t.Context(), ch, 1, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "sora-2", "fixture")
	if err == nil || err.Error() != "video_probe_already_running" {
		t.Fatal("unconfirmed paid task was unlocked")
	}
	good = true
	task, err = service.PollChannelVideoProbe(t.Context(), task, true)
	if err != nil || task.Status != "succeeded" || model.VideoProbePollingState(task).Paused || submits != 1 || polls != 6 {
		t.Fatalf("original task did not recover: %+v %v", task, err)
	}
	ch.Key = "changed-fixture"
	if err := model.UpdateChannel(ch); err != nil {
		t.Fatal("terminal test kept credentials locked", err)
	}
}

func TestImportedMediaProbeUsesFrozenProviderAlias(t *testing.T) {
	newTestDB(t)
	now := time.Now().UTC()
	input := model.ResourceEntryExport{Schema: 1, Revision: 1, GeneratedAt: now, Channels: []model.ResourceEntryChannel{{ID: 100, Name: "source-video", TypeCode: 1, BaseURL: "https://media.invalid", Enabled: true, Groups: []string{"default"}, KeyMode: "random", EndpointGeneration: "endpoint-1", Keys: []string{"fixture-key"}, Resources: []model.ResourceEntryResource{{ModelName: "public-video", UpstreamModel: "doubao-seedance-2-0-260128", RouteKey: "100:public-video", Enabled: true, Groups: []string{"default"}, EndpointTypes: []string{"video-generation"}, Generation: "resource-1"}}}}}
	receipt, err := model.ImportResourceEntries(t.Context(), "media-review", input, now)
	if err != nil {
		t.Fatal(err)
	}
	var ch model.Channel
	if err := model.DB.First(&ch, "id = ?", receipt.Bindings[0].GatewayChannelID).Error; err != nil {
		t.Fatal(err)
	}
	if ch.ModelCapabilities["public-video"] != "VideoGeneration" {
		t.Fatal("import lost media capability")
	}
	if err := model.DB.Exec("UPDATE channels SET model_capabilities = '{}' WHERE id = ?", ch.ID).Error; err != nil {
		t.Fatal(err)
	}
	input.Revision++
	if _, err := model.ImportResourceEntries(t.Context(), "media-review", input, now); err != nil {
		t.Fatal(err)
	}
	if err := model.DB.First(&ch, ch.ID).Error; err != nil {
		t.Fatal(err)
	}
	if ch.ModelCapabilities["public-video"] != "VideoGeneration" {
		t.Fatal("import did not restore legacy missing media hints")
	}
	useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["model"] != "doubao-seedance-2-0-260128" {
			t.Errorf("wrong provider model: %+v", body)
		}
		fmt.Fprint(w, `{"id":"alias-task"}`)
	})
	task, err := service.SubmitChannelVideoProbe(t.Context(), &ch, 1, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "public-video", "fixture", "VideoTasks")
	if err != nil || task.Model != "public-video" || !strings.Contains(task.RequestMeta, "doubao-seedance-2-0-260128") {
		t.Fatalf("alias context not preserved: %+v %v", task, err)
	}
	captured := ch
	if err := model.PrepareResourceEntryProbe(t.Context(), &captured, "public-video"); err != nil {
		t.Fatal(err)
	}
	model.DB.Model(&model.ResourceCatalogRecord{}).Where("id = 1").UpdateColumn("revision", gorm.Expr("revision + 1"))
	_, _, err = model.ReserveVideoProbe(&model.Task{Platform: model.ArkVideoProbePlatform, ChannelID: ch.ID, Model: "public-video", Status: model.TaskStatusSubmitting, KeyIndex: 0, UserID: 1, QuotaReservationID: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"}, &captured)
	if err == nil || err.Error() != "video_probe_channel_changed" {
		t.Fatal("changed resource context admitted a stale generation")
	}
}

func TestCompatibleReconciliationIncludesTestUsage(t *testing.T) {
	newTestDB(t)
	ch := &model.Channel{Name: "test-usage", Type: 1, Models: "sora-2", Key: "fixture-key", BaseURL: "https://media.invalid", Status: 1}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&model.ChannelImageProbe{ChannelID: ch.ID, State: "succeeded", Images: 1}).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.InsertTask(&model.Task{ChannelID: ch.ID, Platform: model.ArkVideoProbePlatform, Status: "succeeded", ResultMeta: `{"seconds":4}`}); err != nil {
		t.Fatal(err)
	}
	useMediaProbeTransport(t, func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"success":true,"data":{"total_used":10,"total_available":100}}`)
	})
	result, err := service.FetchUpstreamTokenUsage(t.Context(), ch)
	if err != nil || result.ProbeUsage == nil || result.ProbeUsage.ImageTests != 1 || result.ProbeUsage.VideoTests != 1 || result.LocalUsedQuota != 0 || !result.Supported {
		t.Fatalf("missing or conflated test usage: %+v %v", result, err)
	}
	if err := model.DB.Migrator().DropTable(&model.ChannelImageProbe{}); err != nil {
		t.Fatal(err)
	}
	result, err = service.FetchUpstreamTokenUsage(t.Context(), ch)
	if err != nil || result.ProbeUsageStatus != "unavailable" || !result.Supported {
		t.Fatal("local statistics failure hid upstream results")
	}
}
