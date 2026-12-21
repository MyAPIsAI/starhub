package controller

import (
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/setting"
)

func TestPlazaQualityDatesVisibilityAndPrivateGroups(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	if err := setting.UpdateRatio(setting.OptionKeyGroupRatio, `{"default":1,"private":1}`); err != nil {
		t.Fatal(err)
	}
	if err := model.UpsertServiceGroup(&model.ServiceGroupConfig{GroupID: "private", Name: "Private", Enabled: true, Visibility: "custom", AccountIDs: "99999"}); err != nil {
		t.Fatal(err)
	}
	name := "vendor/model,variant"
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: name}); err != nil {
		t.Fatal(err)
	}
	read := func(values url.Values) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "/api/plaza/quality?"+values.Encode(), nil)
		w := httptest.NewRecorder()
		PlazaQuality(w, r)
		return w
	}
	w := read(url.Values{"model": {name}, "group": {"default"}})
	var view model.PlazaQualityDay
	decodeData(t, w, &view)
	if view.Model != name || view.Group != "default" || !view.Version || len(view.Hours) != 24 || view.Overall.SuccessRate != nil || w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("invalid empty projection: %s", w.Body.String())
	}
	for _, forbidden := range []string{"user_id", "token_id", "channel_id", "quota", "request_id"} {
		if strings.Contains(w.Body.String(), forbidden) {
			t.Fatal("private fields leaked", forbidden)
		}
	}
	for _, tc := range []struct {
		values url.Values
		code   int
	}{
		{url.Values{"model": {name}, "group": {"private"}}, 403},
		{url.Values{"model": {"not-listed"}}, 404},
		{url.Values{"model": {""}}, 400},
		{url.Values{"model": {strings.Repeat("x", 129)}}, 400},
		{url.Values{"model": {name}, "date": {"2026-02-30"}}, 400},
		{url.Values{"model": {name}, "date": {time.Now().UTC().AddDate(0, 0, 1).Format("2006-01-02")}}, 400},
		{url.Values{"model": {name}, "date": {time.Now().UTC().AddDate(0, 0, -90).Format("2006-01-02")}}, 400},
	} {
		if got := read(tc.values); got.Code != tc.code {
			t.Errorf("%v: %d %s", tc.values, got.Code, got.Body.String())
		}
	}
	owner := newUser(t, "quality-owner", common.RoleUser, 0)
	if err := model.DB.Model(&model.ServiceGroupConfig{}).Where("group_id = ?", "private").UpdateColumn("account_ids", strconv.FormatInt(owner.ID, 10)).Error; err != nil {
		t.Fatal(err)
	}
	session := middleware.Sessions.Create(owner.ID, time.Hour)
	t.Cleanup(func() { middleware.Sessions.Remove(session) })
	r := httptest.NewRequest("GET", "/api/plaza/quality?"+url.Values{"model": {name}, "group": {"private"}}.Encode(), nil)
	r.Header.Set("Authorization", "Bearer "+session)
	private := httptest.NewRecorder()
	PlazaQuality(private, r)
	var privateView model.PlazaQualityDay
	decodeData(t, private, &privateView)
	if privateView.Group != "private" {
		t.Fatalf("authorized group scope lost: %s", private.Body.String())
	}
	if anonymous := read(url.Values{"model": {name}, "group": {"private"}}); anonymous.Code != 403 {
		t.Fatal("private group became public")
	}
	if err := model.DB.Migrator().DropTable(&model.Log{}); err != nil {
		t.Fatal(err)
	}
	if got := read(url.Values{"model": {name}}); got.Code != 503 {
		t.Fatal("failed query returned empty success", got.Body.String())
	}
}
