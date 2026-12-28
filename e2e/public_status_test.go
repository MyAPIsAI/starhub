package main

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/model"
)

func TestPublicStatusOverviewUsesOneAnonymousScopeForEveryIdentity(t *testing.T) {
	env := setupRelayApp(t)
	group := doRequest(env.base, "PUT", "/api/service-group", env.session, map[string]any{"group_id": "private", "name": "Private fixture", "multiplier": "1", "enabled": true, "visibility": "custom", "account_ids": []string{strconv.FormatInt(env.rootID, 10)}})
	if group.Status != 200 {
		t.Fatalf("register private fixture group: %d %s", group.Status, group.Body)
	}
	public := true
	if err := model.UpsertServiceGroup(&model.ServiceGroupConfig{GroupID: "default", Name: "Public fixture", Enabled: true, StatusPublic: &public}); err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Model(&model.ServiceGroupConfig{}).Where("group_id = 'default'").Update("created_at", time.Now().Add(-time.Minute).Unix()).Error; err != nil {
		t.Fatal(err)
	}
	id := createChannelID(t, env, map[string]any{"name": "Public status fixture", "models": "public-model", "key": "private-upstream-key"})
	createChannelID(t, env, map[string]any{"name": "Private fixture", "models": "hidden-model", "group": "private", "key": "hidden-key"})
	for range model.StatusGroupMinSamples {
		if err := model.DB.Create(&model.Log{ChannelID: id, Model: "public-model", RequestGroup: "default", Status: 2, DurationMs: 25}).Error; err != nil {
			t.Fatal(err)
		}
	}
	user := &model.User{Username: "public-status-viewer", Password: "unused-password", Group: "default", Role: common.RoleUser, Status: 1, AffCode: common.GenerateAffCode()}
	if err := model.CreateUser(user); err != nil {
		t.Fatal(err)
	}
	var models []model.PublicStatusModel
	for _, token := range []string{"", env.session, fixtureSession(t, user)} {
		response := doRequest(env.base, http.MethodGet, "/api/status/overview?user_id=999&group=default&days=99999", token, nil)
		var decoded struct {
			Data model.PublicStatusOverview `json:"data"`
		}
		if response.Status != 200 || json.Unmarshal([]byte(response.Body), &decoded) != nil || len(decoded.Data.Models) != 1 || decoded.Data.Models[0].Recent.SuccessRate == nil || *decoded.Data.Models[0].Recent.SuccessRate != 0 {
			t.Fatalf("public status: %d %s", response.Status, response.Body)
		}
		current := decoded.Data.Models
		for i := range current {
			var hours, days int64
			for _, bucket := range current[i].Hours {
				if bucket.From < decoded.Data.WindowStart || bucket.Until > decoded.Data.WindowEnd || bucket.From >= bucket.Until {
					t.Fatal("invalid public hour window")
				}
				hours += bucket.TotalRequests
			}
			for _, bucket := range current[i].Days {
				days += bucket.TotalRequests
			}
			if hours != model.StatusGroupMinSamples || days != model.StatusGroupMinSamples {
				t.Fatal("public history lost or expanded its anonymous scope", hours, days)
			}
			// Bucket boundaries advance with wall time, independently of identity.
			current[i].Hours, current[i].Days = nil, nil
		}
		if models == nil {
			models = current
			// Cross a real clock boundary so this check cannot depend on fast I/O.
			time.Sleep(max(0, time.Until(time.Unix(decoded.Data.GeneratedAt+1, 0))))
		} else if !reflect.DeepEqual(models, current) {
			t.Fatal("public observations changed with the viewer's identity")
		}
		for _, secret := range []string{"hidden-model", "private-upstream-key", "hidden-key", "channel_id", "user_id", "quota", "token_id"} {
			if strings.Contains(response.Body, secret) {
				t.Fatal("public response exposed private fields", secret)
			}
		}
	}
	for _, tc := range []struct {
		path, token string
		status      int
	}{
		{"/api/status/overview?group=private", env.session, 404},
		{"/api/status/account-overview?group=private", "", 401},
		{"/api/status/account-overview?group=private", fixtureSession(t, user), 404},
		{"/api/status/account-overview?group=private", env.session, 200},
		{"/api/status/admin-overview?group=private", fixtureSession(t, user), 403},
		{"/api/status/admin-overview?group=private", env.session, 200},
	} {
		if response := doRequest(env.base, http.MethodGet, tc.path, tc.token, nil); response.Status != tc.status {
			t.Fatalf("scope %s: %d %s", tc.path, response.Status, response.Body)
		}
	}
	if response := doRequest(env.base, http.MethodGet, "/api/service-quality", "", nil); response.Status != 401 {
		t.Fatal("personal metrics lost authentication")
	}
}
