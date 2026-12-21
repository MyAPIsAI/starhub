package controller

import (
	"encoding/csv"
	"math/big"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"starhub/common"
	"starhub/model"
)

func TestRequestAlignmentSummaryProjectionAndSearch(t *testing.T) {
	newTestDB(t)
	root := newUser(t, "alignment-root", common.RoleRoot, 0)
	other := newUser(t, "alignment-other", common.RoleUser, 0)
	channel := model.Channel{Name: "hidden-channel-alignment", Models: "test", Status: 1}
	if err := model.DB.Create(&channel).Error; err != nil {
		t.Fatal(err)
	}
	const largeQuota int64 = 9000000000000000
	for i, owner := range []int64{root.ID, root.ID, other.ID} {
		entry := model.Log{ID: 9007199254740993 + int64(i), UserID: owner, ChannelID: channel.ID, TokenID: 9007199254740999, TokenName: "literal_%_key", Model: "test", Quota: largeQuota, QuotaRemainderNano: 123, Status: 1, RequestID: "alignment-" + strconv.Itoa(i), RoutingEvidence: `{"resource_id":"private-resource-alignment"}`}
		if err := model.DB.Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	type item struct {
		ID               int64
		LogReference     string `json:"log_reference"`
		OwnerReference   string `json:"owner_reference"`
		TokenReference   string `json:"token_reference"`
		ChannelReference string `json:"channel_reference"`
		UserName         string `json:"user_name"`
		ChannelName      string `json:"channel_name"`
		ChannelID        int64  `json:"channel_id"`
	}
	type result struct {
		Items   []item               `json:"items"`
		Total   int64                `json:"total"`
		Summary model.LogPageSummary `json:"summary"`
	}
	get := func(query string, role int) result {
		t.Helper()
		var page result
		decodeData(t, call(ListLogs, testRequest{target: "/api/log?" + query, userID: root.ID, role: role}), &page)
		return page
	}
	page := get("page_size=1", common.RoleRoot)
	want := new(big.Int).Mul(common.QuotaMoney(largeQuota, 123), big.NewInt(3)).String()
	if page.Total != 3 || len(page.Items) != 1 || page.Summary.ChargedNano != want {
		t.Fatalf("pagination changed exact full-scope summary: %+v want %s", page, want)
	}
	row := page.Items[0]
	if row.LogReference != "log_9007199254740995" || row.TokenReference != "9007199254740999" || row.OwnerReference != strconv.FormatInt(other.ID, 10) || row.UserName != other.Username || row.ChannelName != channel.Name || row.ChannelReference != strconv.FormatInt(channel.ID, 10) {
		t.Fatalf("canonical references/current names lost: %+v", row)
	}
	mine := get("scope=mine&page_size=1", common.RoleRoot)
	if mine.Total != 2 || mine.Summary.ChargedNano != new(big.Int).Mul(common.QuotaMoney(largeQuota, 123), big.NewInt(2)).String() {
		t.Fatalf("mine scope changed: %+v", mine)
	}
	private := get("", common.RoleUser)
	if private.Total != 2 || private.Items[0].ChannelID != 0 || private.Items[0].ChannelReference != "" || private.Items[0].ChannelName != "" || private.Items[0].UserName != "" {
		t.Fatalf("private channel projection leaked: %+v", private)
	}
	for _, term := range []string{channel.Name, "private-resource-alignment", other.Username, "9007199254740999", "log_9007199254740993", "literal_%_key"} {
		matched := get("query="+url.QueryEscape(term), common.RoleRoot)
		if matched.Total == 0 {
			t.Errorf("admin search did not match %q", term)
		}
	}
	for _, term := range []string{channel.Name, "private-resource-alignment", other.Username} {
		if got := get("query="+url.QueryEscape(term)+"&admin_details=true", common.RoleUser); got.Total != 0 {
			t.Errorf("unprivileged search exposed %q: %+v", term, got)
		}
	}
	if got := get("query=literalZZkey", common.RoleRoot); got.Total != 0 {
		t.Fatalf("literal wildcard search widened: %+v", got)
	}
	filtered := get("query="+other.Username, common.RoleRoot)
	if filtered.Total != 1 || filtered.Summary.ChargedNano != common.QuotaMoney(largeQuota, 123).String() {
		t.Fatalf("filtered exact total included other matches: %+v", filtered)
	}
	empty := get("query="+other.Username+"&scope=mine", common.RoleRoot)
	if empty.Total != 0 || empty.Summary.ChargedNano != "0" {
		t.Fatalf("empty scoped total is not confirmed zero: %+v", empty)
	}
	if got := get("query=log_"+strconv.FormatInt(root.ID, 10), common.RoleRoot); got.Total != 0 {
		t.Fatalf("log reference expanded into account or channel matches: %+v", got)
	}
}

func TestRequestAlignmentCSVScopeFiltersAndFormulaSafety(t *testing.T) {
	newTestDB(t)
	root := newUser(t, "csv-root", common.RoleRoot, 0)
	other := newUser(t, "csv-other", common.RoleUser, 0)
	for i, owner := range []int64{root.ID, other.ID, root.ID} {
		entry := model.Log{UserID: owner, TokenID: 66, TokenName: "=SUM(1,2)", Model: "csv-model", Status: 1, Quota: 1, QuotaRemainderNano: 321, RequestID: "csv-" + strconv.Itoa(i), CreatedAt: 1000 + int64(i), FailureStage: "upstream", ActualVendor: "@formula", CallType: "+formula", RequestMode: "-formula"}
		if i == 2 {
			entry.Status = 2
		}
		if err := model.DB.Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	get := func(query string, role int) *httptest.ResponseRecorder {
		return call(ListLogs, testRequest{target: "/api/log?format=requests_csv&" + query, userID: root.ID, role: role})
	}
	cases := []struct {
		name, query string
		role, rows  int
	}{{"admin matching", "status=success&from=1000&until=1002&page_size=1", common.RoleRoot, 2}, {"mine", "scope=mine", common.RoleRoot, 2}, {"forced own", "scope=all&user_id=" + strconv.FormatInt(other.ID, 10), common.RoleUser, 2}, {"combined filters", "status=success&failure_stage=upstream&token_id=66&model=csv-model&from=1001&until=1002", common.RoleRoot, 1}, {"empty", "status=cancelled", common.RoleRoot, 0}}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rr := get(tc.query, tc.role)
			if rr.Code != 200 || !strings.HasPrefix(rr.Header().Get("Content-Type"), "text/csv") {
				t.Fatalf("export failed: %d %s", rr.Code, rr.Body.String())
			}
			rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(rr.Body.String(), "\uFEFF"))).ReadAll()
			if err != nil {
				t.Fatal(err)
			}
			if len(rows) != tc.rows+1 {
				t.Fatalf("got %d data rows want %d", len(rows)-1, tc.rows)
			}
			headers := map[string]int{}
			for i, k := range rows[0] {
				headers[k] = i
			}
			for _, row := range rows[1:] {
				if row[headers["Amount (nano-USD)"]] != "2321" {
					t.Fatalf("inexact amount: %v", row)
				}
				for _, col := range []string{"Token Name", "Recorded Vendor", "Call Type", "Request Mode"} {
					if !strings.HasPrefix(row[headers[col]], "'") {
						t.Errorf("formula not escaped: %s=%q", col, row[headers[col]])
					}
				}
				if tc.role == common.RoleUser && row[headers["User ID"]] != strconv.FormatInt(root.ID, 10) {
					t.Fatal("CSV leaked another owner")
				}
			}
		})
	}
	if rr := get("from=2000&until=1000", common.RoleRoot); rr.Code != 400 {
		t.Fatalf("invalid date accepted: %d", rr.Code)
	}
}
