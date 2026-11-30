package model

import (
	"fmt"
	"starhub/common"
	"sync"
	"testing"
)

func TestRequestObservationAndSettlementMergeInEitherOrderAndConcurrently(t *testing.T) {
	for _, nano := range []bool{false, true} {
		for _, order := range []string{"observation-first", "settlement-first", "concurrent"} {
			t.Run(fmt.Sprintf("nano=%t/%s", nano, order), func(t *testing.T) {
				newTestDB(t)
				user, token := newBillingUser(t, 1000)
				id := "merge-legacy"
				pre, actual := int64(80), int64(30)
				unit := ""
				if nano {
					id = common.NewNanoReservationID()
					pre *= common.NanoPerLegacyQuota
					actual *= common.NanoPerLegacyQuota
					unit = common.MoneyUnitNano
				}
				if err := ReserveQuota(user.ID, token.ID, false, pre, id); err != nil {
					t.Fatal(err)
				}
				bill := &Log{UserID: user.ID, TokenID: token.ID, RequestID: "same-request", Model: "fixture", Status: 2, FailureStage: "billing", ErrorCode: "pricing_expression_failed", PromptTokens: 2000, QuotaReservationID: id, AmountUnit: unit, BillingEvidence: "frozen", PriceVersion: 7}
				intent, err := RecordQuotaSettlement(user.ID, token.ID, false, actual-pre, actual, bill)
				if err != nil {
					t.Fatal(err)
				}
				firstContent := int64(25)
				observe := func() {
					entry := &Log{FirstContentMS: &firstContent, RequestGroup: "historical-group", CallType: "responses", RequestMode: "stream", UserID: user.ID, TokenID: token.ID, RequestID: "same-request", Model: "fixture", Status: 1, RequestObserved: true, HTTPStatus: 200, UpstreamAttempts: 1, RequestPath: "/v1/responses", RoutingEvidence: "route-fixture", UsageSource: "upstream"}
					if err := FinalizeRequestLog(entry); err != nil {
						t.Error(err)
					}
				}
				settle := func() {
					if _, _, err := ApplyQuotaSettlement(intent.ID); err != nil {
						t.Error(err)
					}
				}
				switch order {
				case "observation-first":
					observe()
					settle()
				case "settlement-first":
					settle()
					observe()
				case "concurrent":
					var wg sync.WaitGroup
					for i := 0; i < 8; i++ {
						wg.Add(2)
						go func() { defer wg.Done(); observe() }()
						go func() { defer wg.Done(); settle() }()
					}
					wg.Wait()
				}
				settle()
				observe()
				rows, total, err := ListLogs(user.ID, 1, 10, "")
				if err != nil || total != 1 {
					t.Fatalf("rows=%+v total=%d err=%v", rows, total, err)
				}
				row := rows[0]
				if row.FirstContentMS == nil || *row.FirstContentMS != 25 || row.RequestGroup != "historical-group" || row.CallType != "responses" || row.RequestMode != "stream" {
					t.Fatalf("lost request dimensions: %+v", row)
				}
				if row.PromptTokens != 2000 || row.BillingEvidence != "frozen" || row.PriceVersion != 7 || row.Quota != 30 || row.RequestPath != "/v1/responses" || row.HTTPStatus != 200 || row.RoutingEvidence != "route-fixture" || !row.RequestObserved || row.Status != 2 || row.ErrorCode != "pricing_expression_failed" {
					t.Fatalf("lost facts: %+v", row)
				}
				var links int64
				if err := DB.Model(&MoneyEntry{}).Where("log_id = ?", row.ID).Count(&links).Error; err != nil || links != 1 {
					t.Fatalf("ledger links=%d %v", links, err)
				}
				after, _ := GetUserByID(user.ID)
				if after.Quota != 970 || after.UsedQuota != 30 {
					t.Fatalf("duplicate money: %+v", after)
				}
				if err := VerifyMoneyLedger(user.ID); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}

func TestRequestLogMatchingKeepsOwnersTokensAndEmptyIdentifiersSeparate(t *testing.T) {
	newTestDB(t)
	a, tokenA := newBillingUser(t, 1000)
	if err := DB.Model(a).Update("aff_code", "first-fixture").Error; err != nil {
		t.Fatal(err)
	}
	b, tokenB := newBillingUser(t, 1000)
	other := &Token{UserID: a.ID, Name: "other", RemainQuota: 1000}
	if err := InsertToken(other); err != nil {
		t.Fatal(err)
	}
	for _, pair := range [][2]int64{{a.ID, tokenA.ID}, {a.ID, other.ID}, {b.ID, tokenB.ID}} {
		for _, request := range []string{"same-id", "", ""} {
			if err := FinalizeRequestLog(&Log{UserID: pair[0], TokenID: pair[1], RequestID: request, RequestObserved: true, Status: 1}); err != nil {
				t.Fatal(err)
			}
		}
	}
	var count int64
	DB.Model(&Log{}).Count(&count)
	if count != 9 {
		t.Fatalf("unrelated rows were merged: %d", count)
	}
}
