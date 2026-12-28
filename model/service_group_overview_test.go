package model

import (
	"fmt"
	"testing"

	"starhub/common"
	"starhub/setting"
)

func TestServiceGroupOverviewCountsAndPublicScope(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	if err := SeedOptions(); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveOption(setting.OptionKeyGroupRatio, `{"default":1,"private":1,"disabled":1}`, 0); err != nil {
		t.Fatal(err)
	}
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	public := true
	for _, g := range []ServiceGroupConfig{
		{GroupID: "default", Name: "Public", Enabled: true, StatusPublic: &public},
		{GroupID: "private", Name: "Private", Multiplier: "1", Enabled: true, Visibility: "custom", AccountIDs: "1"},
		{GroupID: "disabled", Name: "Disabled", Multiplier: "1", Enabled: false},
	} {
		if err := UpsertServiceGroup(&g); err != nil {
			t.Fatal(err)
		}
	}
	channel := addChannel(t, "public", "default", "model-a,model-b", 0, 1, common.ChannelStatusEnabled)
	addChannel(t, "duplicate", "default", "model-a", 0, 1, common.ChannelStatusEnabled)
	addChannel(t, "private", "private", "model-c", 0, 1, common.ChannelStatusEnabled)
	addChannel(t, "disabled", "disabled", "model-d", 0, 1, common.ChannelStatusEnabled)
	if _, err := SetChannelResourceEnabled(channel.ID, "model-b", false); err != nil {
		t.Fatal(err)
	}
	user := User{Username: "overview-owner", Group: "default"}
	if err := DB.Create(&user).Error; err != nil {
		t.Fatal(err)
	}
	for i, group := range []string{"default", "", "private", "auto"} {
		token := Token{UserID: user.ID, Group: group, Key: fmt.Sprintf("overview-fixture-%d", i), KeyHash: fmt.Sprintf("overview-hash-%d", i)}
		if err := DB.Create(&token).Error; err != nil {
			t.Fatal(err)
		}
	}
	for i, group := range []string{"private", ""} {
		owner := User{Username: fmt.Sprintf("overview-extra-%d", i), Group: group, AffCode: fmt.Sprintf("overview-extra-%d", i)}
		if err := DB.Create(&owner).Error; err != nil {
			t.Fatal(err)
		}
		if err := DB.Model(&owner).Update("group", group).Error; err != nil {
			t.Fatal(err)
		}
		if err := DB.Create(&Token{UserID: owner.ID, Key: fmt.Sprintf("overview-extra-key-%d", i), KeyHash: fmt.Sprintf("overview-extra-hash-%d", i)}).Error; err != nil {
			t.Fatal(err)
		}
	}
	catalog, err := ReadServiceGroupCatalog(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	view, err := ReadServiceGroupOverview(t.Context(), catalog)
	if err != nil {
		t.Fatal(err)
	}
	if view["default"].AvailableModels != 1 || view["default"].BoundKeys != 3 || !view["default"].StatusIncluded {
		t.Fatalf("public counts: %+v", view)
	}
	if view["private"].AvailableModels != 1 || view["private"].BoundKeys != 2 || view["private"].StatusIncluded {
		t.Fatalf("private counts: %+v", view)
	}
	if view["disabled"].AvailableModels != 0 || view["disabled"].StatusIncluded {
		t.Fatalf("disabled group: %+v", view)
	}
	if _, exists := view["auto"]; exists {
		t.Fatal("automatic token duplicated into configured groups")
	}
	var total int64
	if err := DB.Model(&Token{}).Count(&total).Error; err != nil || total != 6 {
		t.Fatal("overview mutated tokens", total, err)
	}
}
