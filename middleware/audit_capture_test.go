package middleware

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/model"
)

func TestAuditCapturesRoleAndConfirmedChangesWithoutCredentials(t *testing.T) {
	setupAutoRoutingDB(t)
	user := &model.User{Username: "audit-root", Role: common.RoleRoot, Status: common.StatusEnabled}
	if err := model.CreateUser(user); err != nil {
		t.Fatal(err)
	}
	session := Sessions.Create(user.ID, time.Hour)
	t.Cleanup(func() { Sessions.Remove(session) })
	profile := &model.RegionProfile{ID: "audit", Name: "Before", Enabled: true}
	if err := model.SaveRegionProfile(profile, -1); err != nil {
		t.Fatal(err)
	}
	body := `{"id":"audit","name":"After","expected_revision":0,"password":"never-record-this"}`
	handler := Audit(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		read, err := io.ReadAll(r.Body)
		if err != nil || string(read) != body {
			t.Fatal("audit consumed the request body")
		}
		profile.Name = "After"
		if err := model.SaveRegionProfileByActor(profile, 0, user.ID); err != nil {
			t.Fatal(err)
		}
		w.WriteHeader(200)
	}))
	request := httptest.NewRequest("PUT", "/api/region-profile", strings.NewReader(body))
	request.AddCookie(&http.Cookie{Name: "session", Value: session})
	handler.ServeHTTP(httptest.NewRecorder(), request)
	rows, _, err := model.ListAuditLogs(1, 20)
	if err != nil || len(rows) != 1 || rows[0].ActorRole == nil || *rows[0].ActorRole != common.RoleRoot || len(rows[0].Changes) != 1 || rows[0].Changes[0].Field != "name" {
		t.Fatalf("audit omitted real changes: %+v %v", rows, err)
	}
	for _, change := range rows[0].Changes {
		if strings.Contains(change.Field, "password") || strings.Contains(*change.After, "never-record-this") {
			t.Fatal("audit leaked credentials")
		}
	}
}
