package model

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/setting"
)

func TestGroupedStatusVisibilityAndAttribution(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	if err := SeedOptions(); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveOption(setting.OptionKeyGroupRatio, `{"default":1,"private":1,"unlisted":1}`, 0); err != nil {
		t.Fatal(err)
	}
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	public := true
	for _, group := range []ServiceGroupConfig{
		{GroupID: "default", Name: "Public", Enabled: true, StatusPublic: &public},
		{GroupID: "private", Name: "Private", Enabled: true, Visibility: "custom", AccountIDs: "7"},
		{GroupID: "unlisted", Name: "Unlisted", Enabled: true},
	} {
		if err := UpsertServiceGroup(&group); err != nil {
			t.Fatal(err)
		}
	}
	ch := addChannel(t, "fixture", "default,private,unlisted", "fixture-model,rare-model", 0, 1, common.ChannelStatusEnabled)
	at := time.Now().Add(-10 * time.Second).Unix()
	if err := DB.Model(&ServiceGroupConfig{}).Where("1 = 1").Update("created_at", at-100).Error; err != nil {
		t.Fatal(err)
	}
	insert := func(group, model string, count, status int, timestamp int64) {
		t.Helper()
		for range count {
			row := Log{UserID: 999, ChannelID: ch.ID, TokenID: 567, Model: model, RequestGroup: group, CreatedAt: timestamp, Status: status, UpstreamAttempts: 3, RequestObserved: true}
			if err := DB.Create(&row).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	insert("default", "fixture-model", 6, 1, at)
	insert("default", "fixture-model", 5, 3, at)
	insert("default", "fixture-model", 9, 2, at-101)
	insert("default", "rare-model", 1, 2, at)
	insert("private", "fixture-model", 7, 2, at)
	insert("", "fixture-model", 15, 2, at)
	view, err := ReadGroupStatusOverview(t.Context(), "", 0, false)
	if err != nil || view.Scope.Group != "default" || len(view.Scope.Groups) != 1 || len(view.Models) != 2 {
		t.Fatalf("public scope %#v %v", view, err)
	}
	m, rare := view.Models[0], view.Models[1]
	if m.Recent.TotalRequests != 6 || m.Recent.SuccessCount != 6 || m.Recent.CancelledCount != 5 || !rare.Recent.InsufficientData || rare.Recent.TotalRequests != 0 || rare.Recent.SuccessRate != nil {
		t.Fatalf("public projection %v %v", m.Recent, rare.Recent)
	}
	data, _ := json.Marshal(view)
	for _, forbidden := range []string{`"private"`, `"user_id"`, `"token_id"`, `"channel_id"`, `"quota"`} {
		if strings.Contains(string(data), forbidden) {
			t.Fatal("private value escaped projection", forbidden)
		}
	}
	for _, id := range []int64{0, 8} {
		if _, err := ReadGroupStatusOverview(t.Context(), "private", id, false); !errors.Is(err, ErrStatusGroupUnavailable) {
			t.Fatalf("viewer %d was not rejected: %v", id, err)
		}
	}
	for _, internal := range []bool{false, true} {
		scoped, err := ReadGroupStatusOverview(t.Context(), "private", 7, internal)
		if err != nil || scoped.Models[0].Recent.TotalRequests != 7 || scoped.Models[0].Recent.FailedCount != 7 {
			t.Fatalf("private projection %v %v", scoped, err)
		}
	}
	if err := UpsertServiceGroup(&ServiceGroupConfig{GroupID: "default", Name: "Renamed", Enabled: true}); err != nil {
		t.Fatal(err)
	}
	kept, err := ReadGroupStatusOverview(t.Context(), "default", 0, false)
	if err != nil || kept.Scope.Groups[0].Name != "Renamed" {
		t.Fatalf("legacy update cleared consent %v %v", kept, err)
	}
}
