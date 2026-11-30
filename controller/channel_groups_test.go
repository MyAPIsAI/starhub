package controller

import (
	"starhub/model"
	"testing"
)

func TestChannelGroupsRequireConfiguredEnabledDefinitions(t *testing.T) {
	newTestDB(t)
	if _, err := model.SaveOption("group_ratio", `{"default":1,"disabled":0.5}`, 0); err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&model.ServiceGroupConfig{GroupID: "disabled", Name: "Disabled", Enabled: false, Visibility: "common"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Model(&model.ServiceGroupConfig{}).Where("group_id = ?", "disabled").Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	for _, group := range []string{"missing", "disabled", "auto"} {
		result := call(CreateChannel, testRequest{method: "POST", target: "/api/channel", body: `{"name":"invalid","type":1,"key":"fixture","models":"model","group":"` + group + `"}`})
		if result.Code != 400 {
			t.Fatalf("group %q accepted: %d %s", group, result.Code, result.Body)
		}
	}
	var count int64
	model.DB.Model(&model.Channel{}).Count(&count)
	if count != 0 {
		t.Fatal("invalid group created a channel")
	}
}
