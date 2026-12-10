package controller

import (
	"reflect"
	"testing"

	"starhub/common"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/setting"
)

func TestPlazaAvailabilityMatchesMetadataGroupScope(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	if err := setting.UpdateRatio(setting.OptionKeyModelRatio, `{"restricted":1}`); err != nil {
		t.Fatal(err)
	}
	if err := setting.UpdateRatio(setting.OptionKeyGroupRatio, `{"default":1,"premium":1}`); err != nil {
		t.Fatal(err)
	}
	for _, group := range []string{"default", "premium"} {
		if err := model.InsertChannel(&model.Channel{Name: group, Group: group, Models: "restricted", Type: channel.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Weight: 1}); err != nil {
			t.Fatal(err)
		}
	}
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: "restricted", Tags: "text", CompatibleGroups: "premium"}); err != nil {
		t.Fatal(err)
	}
	for _, group := range []string{"default", "premium"} {
		rows, err := buildPlazaRows(t.Context(), group, group, 0)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, row := range rows {
			if row.ID != "restricted" {
				continue
			}
			found = true
			if !reflect.DeepEqual(row.AvailableGroups, []string{"premium"}) || row.IsAvailable != (group == "premium") || (group == "default" && len(row.Protocols) != 0) {
				t.Fatalf("group %s advertised an incompatible model: %+v", group, row)
			}
		}
		if !found {
			t.Fatal("restricted model metadata disappeared")
		}
	}
}
