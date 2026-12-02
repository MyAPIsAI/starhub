package controller

import (
	"encoding/json"
	"starhub/common"
	"starhub/model"
	"testing"
)

func TestLegacyRegionWritesRequireRootRevisionAndRecordHistory(t *testing.T) {
	newTestDB(t)
	t.Setenv("STARHUB_REGION_PROFILE", "default")
	profile := &model.RegionProfile{ID: "default", Name: "Default", FeatureFlags: `{"relay":true}`, Enabled: true}
	if err := model.SaveRegionProfile(profile, -1); err != nil {
		t.Fatal(err)
	}
	body := `{"id":"default","name":"Changed","feature_flags":"{\"relay\":false}","expected_revision":0}`
	expectStatus(t, call(SaveRegionProfileHandler, testRequest{method: "PUT", target: "/api/region-profile", role: common.RoleAdmin, userID: 7, body: body}), 403)
	for _, invalid := range []string{`{"id":"default","name":"Changed"}`, `{"id":"default","name":"Changed","expected_revision":-1}`} {
		expectStatus(t, call(SaveRegionProfileHandler, testRequest{method: "PUT", target: "/api/region-profile", role: common.RoleRoot, body: invalid}), 400)
	}
	expectStatus(t, call(SaveRegionProfileHandler, testRequest{method: "PUT", target: "/api/region-profile", role: common.RoleRoot, userID: 7, body: body}), 200)
	expectStatus(t, call(SaveRegionProfileHandler, testRequest{method: "PUT", target: "/api/region-profile", role: common.RoleRoot, userID: 7, body: body}), 409)
	rows, err := model.ReadRegionFeatureHistory(t.Context(), "default")
	if err != nil || len(rows) != 2 || rows[0].Kind != "profile" || rows[0].ActorID != 7 || rows[0].Revision != 1 {
		t.Fatalf("legacy write missing history: %+v %v", rows, err)
	}
	expectStatus(t, call(SaveRegionProfileFeatures, testRequest{method: "PUT", target: "/api/region-profile/features", role: common.RoleRoot, userID: 7, body: `{"expected_profile_id":"default","expected_revision":1,"features":{"registration":false}}`}), 200)
	var overview map[string]any
	response := call(RegionProfileOverview, testRequest{target: "/api/region-profile-overview", role: common.RoleAdmin})
	if err := json.Unmarshal(decodeEnvelope(t, response).Data, &overview); err != nil {
		t.Fatal(err)
	}
	if len(overview["history"].([]any)) != 3 {
		t.Fatal("mixed write paths lost revisions")
	}
	if err := model.DB.Migrator().DropTable(&model.RegionFeatureRevision{}); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, call(SaveRegionProfileHandler, testRequest{method: "PUT", target: "/api/region-profile", role: common.RoleRoot, body: `{"id":"default","name":"Must roll back","expected_revision":2}`}), 400)
	got, err := model.GetRegionProfile("default")
	if err != nil || got.Revision != 2 || got.Name != "Changed" {
		t.Fatalf("history failure committed configuration: %+v %v", got, err)
	}
}

func TestLegacyRegionDeleteRequiresRootAndCurrentRevision(t *testing.T) {
	newTestDB(t)
	t.Setenv("STARHUB_REGION_PROFILE", "default")
	for _, id := range []string{"default", "unused"} {
		if err := model.SaveRegionProfile(&model.RegionProfile{ID: id, Name: id, Enabled: true}, -1); err != nil {
			t.Fatal(err)
		}
	}
	request := testRequest{method: "DELETE", target: "/api/region-profile/unused", path: map[string]string{"id": "unused"}, role: common.RoleAdmin, body: `{"expected_revision":0}`}
	expectStatus(t, call(DeleteRegionProfileHandler, request), 403)
	request.role = common.RoleRoot
	request.body = `{}`
	expectStatus(t, call(DeleteRegionProfileHandler, request), 400)
	request.body = `{"expected_revision":1}`
	expectStatus(t, call(DeleteRegionProfileHandler, request), 409)
	request.body = `{"expected_revision":0}`
	expectStatus(t, call(DeleteRegionProfileHandler, request), 200)
}

func TestRegionProfileOverviewPermissionsFallbackAndFeatureWrite(t *testing.T) {
	newTestDB(t)
	t.Setenv("STARHUB_REGION_PROFILE", "")
	for _, role := range []int{0, 1, 5, 99, 101} {
		expectStatus(t, call(RegionProfileOverview, testRequest{target: "/api/region-profile-overview", role: role}), 403)
	}
	rr := call(RegionProfileOverview, testRequest{target: "/api/region-profile-overview", role: common.RoleAdmin})
	expectStatus(t, rr, 200)
	if rr.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal("overview may be cached publicly")
	}
	var fallback struct {
		Persisted bool   `json:"persisted"`
		ActiveID  string `json:"active_id"`
	}
	decodeData(t, rr, &fallback)
	if fallback.Persisted || fallback.ActiveID != "default" {
		t.Fatal("legacy defaults claimed to be persisted")
	}
	profile := &model.RegionProfile{ID: "default", Name: "Saved default", Enabled: true}
	if err := model.SaveRegionProfile(profile, -1); err != nil {
		t.Fatal(err)
	}
	body := `{"expected_profile_id":"default","expected_revision":0,"features":{"registration":false}}`
	expectStatus(t, call(SaveRegionProfileFeatures, testRequest{method: "PUT", target: "/api/region-profile/features", role: common.RoleAdmin, body: body}), 403)
	expectStatus(t, call(SaveRegionProfileFeatures, testRequest{method: "PUT", target: "/api/region-profile/features", role: common.RoleRoot, body: body}), 200)
	expectStatus(t, call(SaveRegionProfileFeatures, testRequest{method: "PUT", target: "/api/region-profile/features", role: common.RoleRoot, body: body}), 409)
	for _, body := range []string{`{}`, `{"expected_revision":1,"features":null}`, `{"expected_profile_id":"default","expected_revision":1,"features":{"relay":"false"}}`, `{"expected_profile_id":"default","expected_revision":1,"features":{"relay":false},"timezone":"UTC"}`} {
		expectStatus(t, call(SaveRegionProfileFeatures, testRequest{method: "PUT", target: "/api/region-profile/features", role: common.RoleRoot, body: body}), 400)
	}
	expectStatus(t, call(SaveRegionProfileFeatures, testRequest{method: "PUT", target: "/api/region-profile/features", role: common.RoleRoot, body: `{"expected_profile_id":"default","expected_revision":1,"features":{"relay":null}}`}), 400)
	rows, err := model.ReadRegionFeatureHistory(t.Context(), "default")
	if err != nil || len(rows) != 2 {
		t.Fatalf("invalid payload created history: %+v %v", rows, err)
	}
}
