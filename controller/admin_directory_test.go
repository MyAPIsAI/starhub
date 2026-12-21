package controller

import (
	"context"
	"fmt"
	"math"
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
				if row.Directory.MaskedPhone != "+86****5678" || row.Directory.KeyCount != 2 || row.Directory.EnabledKeyCount != 1 || row.Directory.RequestCount != "0" || row.Directory.TotalTokens != "0" || row.Directory.MonthSpendNano != "0" || row.Directory.LastCallAt != 0 || row.Directory.MonthUntil <= row.Directory.MonthFrom {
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

func TestAdminDirectoryRetainedUsageAndEnabledKeys(t *testing.T) {
	newTestDB(t)
	owner := newUser(t, "directory-usage-owner", common.RoleUser, 0)
	other := newUser(t, "directory-usage-other", common.RoleUser, 0)
	empty := newUser(t, "directory-usage-empty", common.RoleUser, 0)
	now := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).Unix()
	if err := model.DB.Create(&[]model.Log{
		{UserID: owner.ID, CreatedAt: from - 1, Status: 1, PromptTokens: math.MaxInt64, CompletionTokens: math.MaxInt64, Quota: 99},
		{UserID: owner.ID, CreatedAt: now.Unix(), Status: 2, PromptTokens: 1, CompletionTokens: 2, QuotaRemainderNano: 7},
		{UserID: other.ID, CreatedAt: now.Unix(), PromptTokens: 33},
		{UserID: 0, CreatedAt: now.Unix(), PromptTokens: 777},
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&[]model.Token{
		{UserID: owner.ID, Key: "directory-enabled", KeyHash: "directory-enabled", Status: 1},
		{UserID: owner.ID, Key: "directory-expired-enabled", KeyHash: "directory-expired-enabled", Status: 1, ExpiredTime: 1},
		{UserID: owner.ID, Key: "directory-disabled", KeyHash: "directory-disabled", Status: 2},
		{UserID: other.ID, Key: "directory-other", KeyHash: "directory-other", Status: 1},
	}).Error; err != nil {
		t.Fatal(err)
	}
	facts, err := model.ReadAdminDirectoryFacts(t.Context(), now, owner.ID, empty.ID)
	if err != nil {
		t.Fatal(err)
	}
	got := facts[owner.ID]
	if got.RequestCount != "2" || got.TotalTokens != "18446744073709551617" || got.KeyCount != 3 || got.EnabledKeyCount != 2 || got.LastCallAt != now.Unix() || got.MonthSpendNano != "7" {
		t.Fatalf("incorrect scoped usage: %+v", got)
	}
	zero := facts[empty.ID]
	if zero.RequestCount != "0" || zero.TotalTokens != "0" || zero.EnabledKeyCount != 0 || zero.KeyCount != 0 || zero.MonthSpendNano != "0" {
		t.Fatalf("empty owner did not retain known zero: %+v", zero)
	}
	if len(facts) != 2 {
		t.Fatalf("cross-owner or unowned usage leaked: %+v", facts)
	}
	rr := call(ListUsers, testRequest{target: fmt.Sprintf("/api/user?directory=1&page=1&user_id=%d", owner.ID), role: common.RoleAdmin})
	expectStatus(t, rr, 200)
	var page struct {
		Items []struct {
			Directory model.AdminDirectoryFact `json:"directory"`
		} `json:"items"`
	}
	decodeData(t, rr, &page)
	if len(page.Items) != 1 || page.Items[0].Directory.RequestCount != "2" || page.Items[0].Directory.TotalTokens != "18446744073709551617" || page.Items[0].Directory.EnabledKeyCount != 2 {
		t.Fatalf("directory wire projection lost counters: %+v", page)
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
