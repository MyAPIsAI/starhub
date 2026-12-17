package controller

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
	"starhub/setting"
)

func TestTokenGrantSnapshotAcrossPublication(t *testing.T) {
	newTestDB(t)
	owner := newUser(t, "snapshot-owner", common.RoleUser, 1000000)
	mustChannel(t, "original", "alpha,beta", "fixture", 1)
	mustChannel(t, "inactive", "inactive", "fixture", 2)
	write := func(handler http.HandlerFunc, fields map[string]any, status int) *httptest.ResponseRecorder {
		method := "POST"
		if fields["id"] != nil {
			method = "PUT"
		}
		w := call(handler, testRequest{method: method, target: "/api/token", userID: owner.ID, role: owner.Role, body: mustJSON(t, fields)})
		expectStatus(t, w, status)
		return w
	}
	write(CreateToken, map[string]any{"name": "omitted"}, 400)
	for _, limits := range []string{"", " , ", "alpha,myapis-auto", "veyra-auto", "future", "inactive", strings.Repeat("x", 1025)} {
		write(CreateToken, map[string]any{"name": "invalid", "model_limits": limits}, 400)
	}
	var created model.Token
	decodeData(t, write(CreateToken, map[string]any{"name": "legacy", "model_limits": " alpha, beta,alpha "}, 200), &created)
	if created.ModelLimits != "alpha,beta" {
		t.Fatalf("unexpected grant snapshot %q", created.ModelLimits)
	}
	choices, err := model.ReadOwnedTokenChoices(owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	owned, _, err := model.MutateOwnedToken(owner.ID, "initial", "create", 0, "", choices.Revision, map[string]any{"name": "owned", "model_limits": "alpha,beta", "unlimited_quota": true})
	if err != nil {
		t.Fatal(err)
	}
	mustChannel(t, "published", "future", "fixture", 1)
	patch := func(operation, limits string) error {
		_, _, err := model.MutateOwnedToken(owner.ID, operation, "update", owned.ID, model.TokenManagementRevision(owned), choices.Revision, map[string]any{"model_limits": limits})
		return err
	}
	if !errors.Is(patch("stale", "alpha,beta,future"), model.ErrOwnedTokenConflict) {
		t.Fatal("a stale catalog revision authorized a newly published model")
	}
	choices, err = model.ReadOwnedTokenChoices(owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := patch("empty", " , "); !errors.Is(err, model.ErrTokenModelPolicy) {
		t.Fatalf("empty owned grant update returned %v", err)
	}
	write(UpdateToken, map[string]any{"id": created.ID, "name": "renamed"}, 200)
	write(UpdateToken, map[string]any{"id": created.ID, "name": "invalid", "model_limits": ""}, 400)
	stored, err := model.GetTokenByID(created.ID)
	if err != nil || stored.Name != "renamed" || stored.ModelLimits != "alpha,beta" {
		t.Fatal("metadata or rejected edit changed grants")
	}
	check := func(token *model.Token, allowed bool) {
		t.Helper()
		key := "Bearer " + token.PlaintextKey()
		list := httptest.NewRequest("GET", "/v1/models", nil)
		list.Header.Set("Authorization", key)
		w := httptest.NewRecorder()
		middleware.TokenAuth(http.HandlerFunc(ListModels)).ServeHTTP(w, list)
		if w.Code != 200 || strings.Contains(w.Body.String(), "future") != allowed || !strings.Contains(w.Body.String(), "alpha") {
			t.Fatalf("unexpected catalog %d %s", w.Code, w.Body)
		}
		req := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"future"}`))
		req.Header.Set("Authorization", key)
		req.Header.Set("Content-Type", "application/json")
		w = httptest.NewRecorder()
		reached := false
		middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			reached = true
			w.WriteHeader(204)
		}))).ServeHTTP(w, req)
		if reached != allowed || (!allowed && w.Code != 403) || (allowed && w.Code != 204) {
			t.Fatalf("unexpected relay admission %d %s", w.Code, w.Body)
		}
	}
	check(stored, false)
	check(owned, false)

	if err := patch("confirmed", "alpha,beta,future"); err != nil {
		t.Fatal(err)
	}
	check(owned, true)
	check(stored, false)
}

func TestSmartGrantSnapshotAndFallbacks(t *testing.T) {
	newTestDB(t)
	owner := newUser(t, "smart-grants", common.RoleUser, 1000000)
	if err := setting.UpdateRatio(setting.OptionKeyModelRatio, `{"alpha":1,"beta":2,"future":0.01}`); err != nil {
		t.Fatal(err)
	}
	channels := []*model.Channel{mustChannel(t, "alpha", "alpha", "fixture", 1), mustChannel(t, "beta", "beta", "fixture", 1)}
	stored := &model.Token{UserID: owner.ID, Name: "smart", ModelLimits: "alpha,beta", Status: 1, ExpiredTime: -1, UnlimitedQuota: true}
	if err := model.IssueToken(stored); err != nil {
		t.Fatal(err)
	}
	channels = append(channels, mustChannel(t, "future", "future", "fixture", 1))
	publishControllerSnapshot(t, channels)
	for _, alias := range []string{"myapis-auto", "veyra-auto"} {
		req := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(mustJSON(t, map[string]any{"model": alias, "messages": []map[string]string{{"role": "user", "content": "hello"}}, "max_tokens": 8})))
		req.Header.Set("Authorization", "Bearer "+stored.PlaintextKey())
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if name := r.Context().Value(common.CtxRequestModel); name != "alpha" {
				t.Fatalf("unexpected smart choice %v", name)
			}
			candidates, _ := r.Context().Value(common.CtxSmartFallbacks).([]middleware.SmartFallback)
			if len(candidates) != 1 || candidates[0].Model != "beta" {
				t.Fatalf("unexpected smart fallbacks %+v", candidates)
			}
			w.WriteHeader(204)
		}))).ServeHTTP(w, req)
		if w.Code != 204 {
			t.Fatalf("smart routing failed: %d %s", w.Code, w.Body)
		}
	}
	if err := model.UpdateTokenFields(stored.ID, map[string]any{"smart_access": false}); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"myapis-auto"}`))
	req.Header.Set("Authorization", "Bearer "+stored.PlaintextKey())
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("smart routing reached the relay while disabled")
	}))).ServeHTTP(w, req)
	if w.Code != 403 || !strings.Contains(w.Body.String(), "smart_routing_disabled") {
		t.Fatalf("disabled smart routing: %d %s", w.Code, w.Body)
	}
}
