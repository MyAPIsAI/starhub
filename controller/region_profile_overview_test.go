package controller

import (
	"starhub/common"
	"starhub/model"
	"testing"
)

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
