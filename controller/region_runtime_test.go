package controller

import (
	"encoding/json"
	"net/http"
	"starhub/common"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/dto"
	"testing"
)

func TestRegionRuntimePermissionsAndResponsesStorage(t *testing.T) {
	newTestDB(t)
	newUser(t, "runtime-login", common.RoleUser, 1000)
	if err := model.SaveRegionProfile(&model.RegionProfile{ID: "default", Name: "Default", Enabled: true}, -1); err != nil {
		t.Fatal(err)
	}
	p := model.DefaultRegionRuntime("default")
	p.ResponsesStorageAllowed = false
	p.AsyncContentAllowed = false
	raw, _ := json.Marshal(map[string]any{"profile_id": "default", "expected_revision": 0, "brand_name": p.BrandName, "brand_byline": p.BrandByline, "canonical_origin": "", "session_ttl_seconds": p.SessionTTLSeconds, "cookie_same_site": "strict", "cookie_secure_only": false, "browser_content_allowed": false, "browser_retention_seconds": 60, "responses_storage_allowed": false, "async_content_allowed": false})
	req := testRequest{target: "/api/region-runtime", method: "PUT", role: common.RoleAdmin, body: string(raw)}
	expectStatus(t, call(RegionRuntime, req), 403)
	req.role = common.RoleRoot
	expectStatus(t, call(RegionRuntime, req), 200)
	expectStatus(t, call(RegionRuntime, req), 409)
	login := call(Login, testRequest{target: "/api/user/login", method: "POST", body: `{"username":"runtime-login","password":"secret"}`})
	expectStatus(t, login, 200)
	found := false
	for _, cookie := range login.Result().Cookies() {
		if cookie.Name == "session" {
			found = true
			if cookie.MaxAge != int(p.SessionTTLSeconds) || cookie.SameSite != http.SameSiteStrictMode || !cookie.HttpOnly || cookie.Domain != "" {
				t.Fatalf("actual cookie differs: %+v", cookie)
			}
		}
	}
	if !found {
		t.Fatal("missing session cookie")
	}
	for _, body := range []string{`{"model":"m","input":"hello"}`, `{"model":"m","input":"hello","store":true}`, `{"model":"m","input":"hello","store":false,"previous_response_id":"resp_x"}`} {
		r, err := dto.ParseResponsesRequest([]byte(body))
		if err != nil {
			t.Fatal(err)
		}
		if relay.ValidateResponsesRequest(r) == nil {
			t.Fatalf("storage policy bypass: %s", body)
		}
	}
	r, _ := dto.ParseResponsesRequest([]byte(`{"model":"m","input":"hello","store":false}`))
	if err := relay.ValidateResponsesRequest(r); err != nil {
		t.Fatal(err)
	}
}
