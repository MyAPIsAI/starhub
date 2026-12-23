package controller

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"reflect"
	"slices"
	"testing"

	"starhub/common"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/setting"
)

func TestPlazaProtocols(t *testing.T) {
	tests := []struct {
		name  string
		types []int
		tags  []string
		want  []string
	}{
		{"chat conversion", []int{channel.ChannelTypeGemini}, []string{"text"}, []string{"OpenAI", "Anthropic", "Gemini"}},
		{"vision chat", []int{channel.ChannelTypeClaude}, []string{"text", "vision"}, []string{"OpenAI", "Anthropic", "Gemini"}},
		{"image generation", []int{channel.ChannelTypeOpenAI}, []string{"image"}, []string{"OpenAI"}},
		{"embeddings", []int{channel.ChannelTypeOpenAI}, []string{"embedding"}, []string{"OpenAI"}},
		{"audio", []int{channel.ChannelTypeOpenAI}, []string{"audio"}, []string{"OpenAI"}},
		{"unsupported media channel", []int{channel.ChannelTypeClaude}, []string{"video"}, []string{}},
		{"unknown channel", []int{999}, []string{"text"}, []string{}},
		{"no channel", nil, []string{"text"}, []string{}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := plazaProtocols("fixture", test.types, test.tags, false); !reflect.DeepEqual(got, test.want) {
				t.Fatalf("protocols = %v, want %v", got, test.want)
			}
		})
	}
	if got := plazaProtocols("vendor/model", []int{channel.ChannelTypeOpenAI}, []string{"text"}, false); slices.Contains(got, "Gemini") {
		t.Fatalf("invalid Gemini model path offered: %v", got)
	}
}

func TestResponsesRoutesFollowModelTypeAndResourcePolicy(t *testing.T) {
	newTestDB(t)
	ch := &model.Channel{
		Type:   channel.ChannelTypeOpenAI,
		Key:    "fixture",
		Models: "typed-text,legacy-text,typed-image,hinted-video,doubao-seedance-2.0,chat-only,mixed,managed-chat,managed-responses",
		Group:  "default,vip",
		Status: common.ChannelStatusEnabled,
		ModelCapabilities: map[string]string{
			"hinted-video": "VideoGeneration",
		},
	}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	video, err := model.ListPlaygroundRoutes(context.Background(), "doubao-seedance-2.0", "default")
	if err != nil || len(video) != 1 || video[0].Channel.Key != "" ||
		!videoTaskRoutes(video).isVideo(responsesRouteKey{"doubao-seedance-2.0", "default"}, nil) {
		t.Fatalf("expected a scoped video route without credentials: count=%d err=%v", len(video), err)
	}
	for name, kind := range map[string]string{"typed-text": "text", "typed-image": "image"} {
		if err := model.UpsertModelMeta(&model.ModelMeta{Model: name, ModelType: kind}); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"chat-only", "mixed"} {
		if err := model.RecordChannelProtocolProbe(context.Background(), ch, model.ChannelProtocolProbe{
			Protocol: "Responses", Model: name, HTTPStatus: 404,
		}); err != nil {
			t.Fatal(err)
		}
	}
	managed := &model.Channel{
		Type: channel.ChannelTypeArk, Key: "fixture", Models: "managed-chat,managed-responses,managed-video",
		Group: "managed,other", Status: common.ChannelStatusEnabled,
	}
	if err := model.InsertChannel(managed); err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&model.ResourceGatewayManagedChannel{
		ChannelID: managed.ID, Profile: model.ResourceGatewayAdvancedProfile, Active: true,
	}).Error; err != nil {
		t.Fatal(err)
	}
	for name, capabilities := range map[string]string{"managed-chat": `["text"]`, "managed-responses": `["responses"]`, "managed-video": `["video"]`} {
		if err := model.DB.Create(&model.ResourceGatewayRoute{
			ChannelID: managed.ID, Group: "managed", Model: name, UpstreamModel: "provider-" + name,
			Capabilities: capabilities, Protocols: `["OpenAI"]`,
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	published, err := model.ListPlaygroundRoutes(context.Background(), "managed-video", "managed")
	if err != nil || len(published) != 1 || !videoTaskRoutes(published).isVideo(responsesRouteKey{"managed-video", "managed"}, nil) {
		t.Fatalf("managed video alias was not recognized: count=%d err=%v", len(published), err)
	}
	unverified := &model.Channel{
		Type: channel.ChannelTypeOpenAI, Key: "fixture", Models: "custom-untested,mixed", Group: "default",
		BaseURL: "https://fixture.invalid", Status: common.ChannelStatusEnabled,
	}
	if err := model.InsertChannel(unverified); err != nil {
		t.Fatal(err)
	}
	routes, err := readResponsesRoutes(context.Background(), "", true)
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		model, group string
		channelID    int64
		want         bool
	}{
		{"typed-text", "default", ch.ID, true},
		{"legacy-text", "vip", ch.ID, true},
		{"typed-image", "default", ch.ID, false},
		{"hinted-video", "default", ch.ID, false},
		{"chat-only", "default", ch.ID, false},
		{"custom-untested", "default", unverified.ID, false},
		{"managed-chat", "managed", managed.ID, false},
		{"managed-responses", "managed", managed.ID, true},
		{"managed-responses", "other", managed.ID, false},
	} {
		if got := routes[responsesRouteKey{test.model, test.group}].channels[test.channelID]; got != test.want {
			t.Errorf("%s/%s on channel %d: got %t, want %t", test.model, test.group, test.channelID, got, test.want)
		}
	}

	user := newUser(t, "responses-choices", common.RoleUser, 1000000)
	res := call(GetOwnedTokenChoices, testRequest{
		method: "GET", target: "/api/token/owned-choices?expected_user_id=" + itoa(user.ID),
		userID: user.ID, role: user.Role,
	})
	var choices model.OwnedTokenChoices
	decodeData(t, res, &choices)
	for name, want := range map[string]bool{"doubao-seedance-2.0": true, "hinted-video": true, "typed-text": false} {
		index := slices.IndexFunc(choices.Choices, func(choice model.OwnedTokenChoice) bool {
			return choice.Model == name && choice.Group == "default"
		})
		if index < 0 || choices.Choices[index].VideoTask == nil || *choices.Choices[index].VideoTask != want {
			t.Errorf("expected video_task=%t for %s", want, name)
		}
	}
	for _, test := range []struct {
		name, status string
		available    bool
	}{
		{"typed-text", "", true},
		{"legacy-text", "", true},
		{"chat-only", "unsupported", false},
		{"custom-untested", "unverified", false},
		{"mixed", "unverified", false},
		{"typed-image", "", false},
	} {
		index := slices.IndexFunc(choices.Choices, func(choice model.OwnedTokenChoice) bool {
			return choice.Model == test.name && choice.Group == "default"
		})
		if index < 0 {
			t.Errorf("missing token choice for %s", test.name)
			continue
		}
		choice := choices.Choices[index]
		if slices.Contains(choice.Protocols, "Responses") != test.available || choice.ResponsesStatus != test.status {
			t.Errorf("unexpected token choice for %s: %+v", test.name, choice)
		}
	}
}

func TestPlazaProtocolsFollowGroupAndChannelStatus(t *testing.T) {
	newTestDB(t)
	if err := setting.UpdateRatio(setting.OptionKeyGroupRatio, `{"default":1,"vip":0.8}`); err != nil {
		t.Fatal(err)
	}
	add := func(name, group, modelName string, channelType int) *model.Channel {
		t.Helper()
		ch := &model.Channel{Name: name, Type: channelType, Key: "fixture", Models: modelName, Group: group, Status: common.ChannelStatusEnabled, Weight: 1}
		if err := model.InsertChannel(ch); err != nil {
			t.Fatal(err)
		}
		return ch
	}
	first := add("chat-openai", "default", "gpt-4o", channel.ChannelTypeOpenAI)
	second := add("chat-claude", "default", "gpt-4o", channel.ChannelTypeClaude)
	add("media-claude", "default", "scoped-image", channel.ChannelTypeClaude)
	add("media-openai", "vip", "scoped-image", channel.ChannelTypeOpenAI)
	for _, meta := range []*model.ModelMeta{{Model: "gpt-4o", Tags: "text,vision"}, {Model: "scoped-image", Tags: "image"}, {Model: "metadata-only", Tags: "text"}} {
		if err := model.UpsertModelMeta(meta); err != nil {
			t.Fatal(err)
		}
	}
	rowsFor := func(group string) map[string]plazaRow {
		t.Helper()
		rows, err := buildPlazaRows(context.Background(), group, group, 0)
		if err != nil {
			t.Fatal(err)
		}
		out := make(map[string]plazaRow)
		for _, row := range rows {
			out[row.ID] = row
		}
		return out
	}
	rows := rowsFor("default")
	if got := rows["gpt-4o"]; got.ChannelCount != 2 || !reflect.DeepEqual(got.Protocols, []string{"OpenAI", "Anthropic", "Responses", "Gemini"}) {
		t.Fatalf("mixed chat channel coverage = %#v", got)
	}
	if got := rows["scoped-image"].Protocols; len(got) != 0 {
		t.Fatalf("other group protocols leaked: %v", got)
	}
	if got := rowsFor("vip")["scoped-image"].Protocols; !reflect.DeepEqual(got, []string{"OpenAI"}) {
		t.Fatalf("vip image protocols = %v", got)
	}
	if got := rows["metadata-only"]; got.IsAvailable || len(got.Protocols) != 0 {
		t.Fatalf("metadata-only model is connectable: %#v", got)
	}
	for _, ch := range []*model.Channel{first, second} {
		if err := model.UpdateChannelStatus(ch.ID, common.ChannelStatusManuallyDisabled); err != nil {
			t.Fatal(err)
		}
	}
	if got := rowsFor("default")["gpt-4o"]; got.IsAvailable || got.ChannelCount != 0 || len(got.Protocols) != 0 {
		t.Fatalf("disabled channels still advertised: %#v", got)
	}
	request := httptest.NewRequest("GET", "/api/plaza/models/gpt-4o", nil)
	request.SetPathValue("id", "gpt-4o")
	response := httptest.NewRecorder()
	PlazaGetModel(response, request)
	var envelope struct {
		Data struct {
			Group string   `json:"group"`
			Model plazaRow `json:"model"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if response.Code != 200 || envelope.Data.Group != "default" || envelope.Data.Model.Protocols == nil {
		t.Fatalf("detail group/protocol contract = %s", response.Body.String())
	}
}
