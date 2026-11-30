package controller

import (
	"starhub/common"
	"starhub/model"
	"strings"
	"testing"
)

func TestFinanceHistoryAccessCSVAndWindow(t *testing.T) {
	newTestDB(t)
	user := newUser(t, "history-owner", common.RoleUser, 100)
	if _, err := model.ReadMoneyAccount(user.ID); err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Model(&model.MoneyEntry{}).Where("user_id = ?", user.ID).Updates(map[string]any{"created_at": 86401, "kind": "=formula"}).Error; err != nil {
		t.Fatal(err)
	}
	path := "/api/finance/history?user_id=" + itoa(user.ID) + "&from=86400&until=172800"
	for _, role := range []int{common.RoleFinance, common.RoleAdmin, common.RoleRoot} {
		var result model.FinanceHistory
		decodeData(t, call(GetFinanceHistory, testRequest{target: path, role: role}), &result)
		if result.UserID != user.ID || result.EntriesTotal != 1 {
			t.Fatal(result)
		}
	}
	if rr := call(GetFinanceHistory, testRequest{target: path, role: common.RoleUser}); rr.Code != 403 {
		t.Fatal(rr.Code)
	}
	rr := call(GetFinanceHistory, testRequest{target: path + "&format=csv", role: common.RoleFinance})
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), "'=formula") || !strings.Contains(rr.Body.String(), "200000") {
		t.Fatal(rr.Body.String())
	}
	for _, query := range []string{"user_id=0&from=86400&until=172800", "user_id=1&from=86401&until=172800", "user_id=1&from=86400&until=9999999999"} {
		if rr := call(GetFinanceHistory, testRequest{target: "/?" + query, role: common.RoleRoot}); rr.Code != 400 {
			t.Fatal(rr.Code)
		}
	}
	if err := model.DB.Model(&model.MoneyEntry{}).Where("user_id = ?", user.ID).Update("available_after_nano", "=formula").Error; err != nil {
		t.Fatal(err)
	}
	corrupt := call(GetFinanceHistory, testRequest{target: path + "&format=csv", role: common.RoleFinance})
	if corrupt.Code != 500 || strings.Contains(corrupt.Body.String(), "=formula") {
		t.Fatal("invalid monetary evidence was exported")
	}
}
