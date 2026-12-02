package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
	"starhub/setting"
	"strings"
	"testing"
)

func TestGroupRoutingWriteRequiresIdentityAndRevision(t *testing.T) {
	newTestDB(t)
	group := model.ServiceGroupConfig{GroupID: "default", Name: "Default", Enabled: true, Multiplier: "1"}
	if err := model.UpsertServiceGroup(&group); err != nil {
		t.Fatal(err)
	}
	body := fmt.Sprintf(`{"expected_group_id":%d,"expected_revision":0,"require_scored":true,"price_tier":10,"max_resource_ratio":"1","minimum_quality":"S1"}`, group.ID)
	request := testRequest{method: "PUT", target: "/api/service-group/default/routing", path: map[string]string{"group": "default"}, role: common.RoleUser, body: body}
	expectStatus(t, call(ResourceRoutingPolicy, request), 403)
	request.role = common.RoleAdmin
	expectStatus(t, call(ResourceRoutingPolicy, request), 200)
	expectStatus(t, call(ResourceRoutingPolicy, request), 409)
	request.body = `{"require_scored":false}`
	expectStatus(t, call(ResourceRoutingPolicy, request), 400)
}

func TestLocalRelayHonorsVersionedGroupConstraints(t *testing.T) {
	newTestDB(t)
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}`)
	}))
	defer upstream.Close()
	ch := &model.Channel{Name: "group-constrained", Models: "group-model", Group: "default", Status: 1, Type: 1, Key: "test", BaseURL: upstream.URL, Weight: 1}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	publishControllerSnapshot(t, []*model.Channel{ch})
	_ = setting.UpdateResourceProviderMode(setting.OptionKeyResourceProviderMode, "local")
	g := model.ServiceGroupConfig{GroupID: "default", Name: "Default", Enabled: true, Multiplier: "1"}
	if err := model.UpsertServiceGroup(&g); err != nil {
		t.Fatal(err)
	}
	tier := 11
	p := model.RoutingGroupPolicy{GroupID: "default", PriceTier: &tier, RequireScored: true, MaxResourceRatio: "1", MinimumQuality: "S1"}
	if _, err := model.SaveRoutingGroupPolicyIfRevision(t.Context(), p, g.ID, 0); err != nil {
		t.Fatal(err)
	}
	u := newUser(t, "group-policy-user", common.RoleUser, 1000000)
	tk := mustToken(t, u.ID, 1000000)
	run := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"group-model","messages":[{"role":"user","content":"hello"}]}`))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+tk.PlaintextKey())
		w := httptest.NewRecorder()
		middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat))).ServeHTTP(w, r)
		return w
	}
	if w := run(); w.Code == 200 || calls != 0 {
		t.Fatalf("tier bypass: %d calls=%d %s", w.Code, calls, w.Body)
	}
	tier = 10
	if _, err := model.SaveRoutingGroupPolicyIfRevision(t.Context(), p, g.ID, 1); err != nil {
		t.Fatal(err)
	}
	if w := run(); w.Code != 200 || calls != 1 {
		t.Fatalf("eligible call failed: %d calls=%d %s", w.Code, calls, w.Body)
	}
}
