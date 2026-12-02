package controller

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/model"
)

func TestAdminDirectoryPagesAndFiltersBeforeReadingFacts(t *testing.T) {
	newTestDB(t)
	for i := 0; i < 24; i++ {
		newUser(t, fmt.Sprintf("paged-account-%02d", i), common.RoleUser, 0)
	}
	var result struct {
		Items []struct {
			ID int64 `json:"id"`
		}
		Total    int64
		Page     int
		PageSize int `json:"page_size"`
	}
	rr := call(ListUsers, testRequest{target: "/api/user?directory=1&page=1&q=paged-account", role: common.RoleAdmin})
	expectStatus(t, rr, 200)
	decodeData(t, rr, &result)
	if len(result.Items) != 20 || result.Total != 24 || result.Page != 1 || result.PageSize != 20 {
		t.Fatalf("not paged: %+v", result)
	}
	last := result.Items[19].ID
	rr = call(ListUsers, testRequest{target: "/api/user?directory=1&page=2&q=paged-account", role: common.RoleAdmin})
	decodeData(t, rr, &result)
	if len(result.Items) != 4 || result.Items[0].ID <= last {
		t.Fatalf("pages overlap: %+v", result)
	}
	owner := result.Items[0].ID
	if err := model.DB.Create(&model.UserPhoneIdentity{UserID: owner, PhoneE164: "+8613812345678", VerifiedAt: 1}).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Model(&model.User{}).Where("id = ?", owner).Update("status", 2).Error; err != nil {
		t.Fatal(err)
	}
	for query, expected := range map[string]int{"q=5678": 1, "q=5678&status=1": 0, fmt.Sprintf("user_id=%d", owner): 1} {
		rr = call(ListUsers, testRequest{target: "/api/user?directory=1&page=1&" + query, role: common.RoleAdmin})
		decodeData(t, rr, &result)
		if len(result.Items) != expected {
			t.Fatalf("wrong filter %s: %+v", query, result)
		}
	}
	for _, query := range []string{"page=0", "page=1000001", "page=1&status=3", "page=1&user_id=invalid"} {
		expectStatus(t, call(ListUsers, testRequest{target: "/api/user?directory=1&" + query, role: common.RoleAdmin}), 400)
	}
	facts, err := model.ReadAdminDirectoryFacts(t.Context(), time.Now(), owner)
	if err != nil {
		t.Fatal(err)
	}
	for id := range facts {
		if id != owner {
			t.Fatal("directory scanned other account facts")
		}
	}
}

func TestAdminDirectoryProjection(t *testing.T) {
	newTestDB(t)
	user := newUser(t, "directory-fixture", common.RoleUser, 10)
	if err := model.DB.Create(&model.UserPhoneIdentity{UserID: user.ID, PhoneE164: "+8613812345678", VerifiedAt: 1}).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&[]model.Token{{UserID: user.ID, Key: "secret-fixture-a", KeyHash: "fixture-a", Status: 1}, {UserID: user.ID, Key: "secret-fixture-b", KeyHash: "fixture-b", Status: 2, ExpiredTime: 1}}).Error; err != nil {
		t.Fatal(err)
	}
	for _, role := range []int{common.RoleUser, common.RoleFinance} {
		if rr := call(ListUsers, testRequest{target: "/api/user?directory=1", userID: user.ID, role: role}); rr.Code != 403 {
			t.Fatalf("directory admitted role %d", role)
		}
	}
	for _, role := range []int{common.RoleAdmin, common.RoleRoot} {
		rr := call(ListUsers, testRequest{target: "/api/user?directory=1", userID: user.ID, role: role})
		var users []struct {
			ID        int64                    `json:"id"`
			Directory model.AdminDirectoryFact `json:"directory"`
		}
		decodeData(t, rr, &users)
		if rr.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("directory may be cached")
		}
		found := false
		for _, row := range users {
			if row.ID == user.ID {
				found = true
				if row.Directory.MaskedPhone != "+86****5678" || row.Directory.KeyCount != 2 || row.Directory.MonthSpendNano != "0" || row.Directory.LastCallAt != 0 || row.Directory.MonthUntil <= row.Directory.MonthFrom {
					t.Fatalf("invalid directory facts: %+v", row)
				}
			} else if row.Directory.MonthSpendNano != "0" {
				t.Fatalf("invalid empty account: %+v", row)
			}
		}
		if !found {
			t.Fatal("account missing")
		}
		for _, secret := range []string{"+8613812345678", "secret-fixture", "phone_e164", "password"} {
			if strings.Contains(rr.Body.String(), `"`+secret+`"`) || (secret != "password" && strings.Contains(rr.Body.String(), secret)) {
				t.Fatalf("directory exposed %q", secret)
			}
		}
	}
	rr := call(ListUsers, testRequest{target: "/api/user", role: common.RoleAdmin})
	if strings.Contains(rr.Body.String(), `"directory"`) {
		t.Fatal("legacy projection unexpectedly changed")
	}
}

func TestAdminDirectoryMonthWindow(t *testing.T) {
	newTestDB(t)
	a := newUser(t, "directory-a", common.RoleUser, 0)
	b := newUser(t, "directory-b", common.RoleUser, 0)
	now := time.Date(2026, 11, 28, 10, 30, 0, 0, time.UTC)
	from := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC).Unix()
	logs := []model.Log{
		{UserID: a.ID, CreatedAt: from, Status: 1, Quota: 4503599627371, QuotaRemainderNano: 1},
		{UserID: a.ID, CreatedAt: now.Unix(), Status: 2, QuotaRemainderNano: 2},
		{UserID: a.ID, CreatedAt: from - 1, Status: 1, Quota: 10},
		{UserID: a.ID, CreatedAt: now.Unix() + 1, Status: 1, Quota: 10},
		{UserID: b.ID, CreatedAt: from, Status: 3, QuotaRemainderNano: 3},
		{UserID: 0, CreatedAt: from, Quota: 100},
	}
	if err := model.DB.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}
	facts, err := model.ReadAdminDirectoryFacts(context.Background(), now.In(time.FixedZone("offset", 4*3600)))
	if err != nil {
		t.Fatal(err)
	}
	if facts[a.ID].MonthSpendNano != "9007199254742003" || facts[a.ID].MonthFrom != from || facts[a.ID].MonthUntil != now.Unix()+1 || facts[a.ID].LastCallAt != now.Unix()+1 || facts[b.ID].MonthSpendNano != "3" {
		t.Fatalf("incorrect UTC facts: %+v", facts)
	}
	if _, found := facts[0]; found {
		t.Fatal("unowned probe counted as an account")
	}
}
