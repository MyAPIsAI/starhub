package model

import (
	"starhub/common"
	"testing"
)

func TestOwnedTokenGroupDiagnosticsPreservePrivateAccess(t *testing.T) {
	newTestDB(t)
	user := &User{Username: "group-diagnostics", Status: 1, Role: 1, AffCode: "group-diagnostics"}
	if err := CreateUser(user); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveOption("group_ratio", `{"default":1,"empty":0.5,"private":0.5}`, 0); err != nil {
		t.Fatal(err)
	}
	for _, group := range []ServiceGroupConfig{
		{GroupID: "empty", Name: "Empty", Enabled: true, Visibility: "common"},
		{GroupID: "private", Name: "Private", Enabled: true, Visibility: "custom", AccountIDs: "9999"},
	} {
		if err := DB.Create(&group).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := InsertChannel(&Channel{Name: "private", Type: 1, Status: 1, Key: "fixture", Models: "private-model", Group: "private"}); err != nil {
		t.Fatal(err)
	}
	state, err := ReadOwnedTokenChoices(user.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, choice := range state.Choices {
		if choice.Group == "private" {
			t.Fatal("private model was authorized")
		}
	}
	found := false
	for _, group := range state.Groups {
		if group.Group == "private" {
			t.Fatal("private group leaked to an unassigned user")
		}
		if group.Group == "empty" {
			found = group.State == "no_models" && group.Ratio == 0.5
		}
	}
	if !found {
		t.Fatal("missing empty-group diagnostic")
	}
	if err := DB.Model(user).Update("role", common.RoleAdmin).Error; err != nil {
		t.Fatal(err)
	}
	state, err = ReadOwnedTokenChoices(user.ID)
	if err != nil {
		t.Fatal(err)
	}
	found = false
	for _, group := range state.Groups {
		if group.Group == "private" {
			found = group.State == "not_authorized"
		}
	}
	if !found {
		t.Fatal("administrator did not receive explicit personal access diagnostic")
	}
	for _, choice := range state.Choices {
		if choice.Group == "private" {
			t.Fatal("administrator bypassed personal group access")
		}
	}
}
