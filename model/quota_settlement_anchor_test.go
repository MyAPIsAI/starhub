package model

import (
	"errors"
	"fmt"
	"gorm.io/gorm"
	"path/filepath"
	"starhub/common"
	"sync"
	"sync/atomic"
	"testing"
)

func TestReservationSettlementAnchorSurvivesRestartAndConcurrentRecovery(t *testing.T) {
	for _, mode := range []string{"legacy", "nano", "periodic", "unlimited"} {
		t.Run(mode, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "anchor.db")
			if err := InitDB(path); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = CloseDB() })
			user, token := newBillingUser(t, 10000)
			if mode == "periodic" {
				if err := UpdateTokenFields(token.ID, map[string]any{"quota_period": "daily", "period_quota_limit": int64(1000)}); err != nil {
					t.Fatal(err)
				}
			}
			unlimited := mode == "unlimited"
			if unlimited {
				if err := UpdateTokenFields(token.ID, map[string]any{"unlimited_quota": true}); err != nil {
					t.Fatal(err)
				}
			}
			token, _ = GetTokenByID(token.ID)
			beforeRemain := token.RemainQuota
			id, unit := "restart-anchor", ""
			pre := int64(80)
			if mode != "legacy" {
				id = common.NewNanoReservationID()
				unit = common.MoneyUnitNano
				pre *= common.NanoPerLegacyQuota
			}
			if err := ReserveQuota(user.ID, token.ID, unlimited, pre, id); err != nil {
				t.Fatal(err)
			}
			callback := "test:restart-intent-failure"
			DB.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
				if tx.Statement.Schema != nil && tx.Statement.Schema.Name == "QuotaSettlement" {
					tx.AddError(errors.New("intent table unavailable"))
				}
			})
			entry := Log{QuotaReservationID: id, AmountUnit: unit, RequestID: "restart-request", Model: "original", Status: 2, FailureStage: "billing", ErrorCode: "pricing_expression_failed", PromptTokens: 2000, BillingEvidence: "original-expression-and-meter-facts"}
			if _, err := RecordQuotaSettlement(user.ID, token.ID, unlimited, -pre, 0, &entry); !QuotaSettlementRecorded(err) {
				t.Fatalf("not anchored: %v", err)
			}
			if err := FinalizeRequestLog(&Log{UserID: user.ID, TokenID: token.ID, RequestID: entry.RequestID, RequestObserved: true, Status: 2, FailureStage: "billing", ErrorCode: "pricing_expression_failed", HTTPStatus: 200, UpstreamAttempts: 1, RequestPath: "/v1/responses"}); err != nil {
				t.Fatal(err)
			}
			if err := CloseDB(); err != nil {
				t.Fatal(err)
			}
			if err := InitDB(path); err != nil {
				t.Fatal(err)
			}
			anchors, err := ListUnmaterializedQuotaSettlements(10)
			if err != nil || len(anchors) != 1 {
				t.Fatalf("restart lost anchor: %+v %v", anchors, err)
			}
			var wg sync.WaitGroup
			for i := 0; i < 12; i++ {
				wg.Add(1)
				go func(index int) {
					defer wg.Done()
					var intent *QuotaSettlement
					var err error
					if index%2 == 0 {
						intent, err = MaterializeQuotaSettlement(id)
					} else {
						changed := entry
						changed.Model = "changed-price"
						changed.BillingEvidence = "changed"
						intent, err = RecordQuotaSettlement(user.ID, token.ID, unlimited, 0, pre, &changed)
					}
					if err != nil {
						t.Error(err)
						return
					}
					if _, _, err = ApplyQuotaSettlement(intent.ID); err != nil {
						t.Error(err)
					}
				}(i)
			}
			wg.Wait()
			after, _ := GetUserByID(user.ID)
			key, _ := GetTokenByID(token.ID)
			if after.Quota != user.Quota || after.QuotaRemainderNano != 0 || after.UsedQuota != 0 || key.RemainQuota != beforeRemain || key.UsedQuota != 0 {
				t.Fatalf("incorrect refund: %+v %+v", after, key)
			}
			rows, total, err := ListLogs(user.ID, 1, 10, "")
			if err != nil || total != 1 || rows[0].Model != "original" || rows[0].PromptTokens != 2000 || rows[0].BillingEvidence != entry.BillingEvidence || !rows[0].RequestObserved || rows[0].HTTPStatus != 200 {
				t.Fatalf("lost frozen or observed facts: %+v %v", rows, err)
			}
			var count int64
			DB.Model(&QuotaSettlement{}).Where("reservation_id = ?", id).Count(&count)
			if count != 1 {
				t.Fatalf("duplicate intents: %d", count)
			}
			anchors, err = ListUnmaterializedQuotaSettlements(10)
			if err != nil || len(anchors) != 0 {
				t.Fatalf("completed recovery still queued: %+v %v", anchors, err)
			}
			if err := VerifyMoneyLedger(user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestReservationAnchorRetriesTransientWriteAndChecksCommitReceipt(t *testing.T) {
	for _, kind := range []string{"anchor-write", "intent-confirmation"} {
		t.Run(kind, func(t *testing.T) {
			newTestDB(t)
			user, token := newBillingUser(t, 1000)
			id := common.NewNanoReservationID()
			pre := int64(160000)
			if err := ReserveQuota(user.ID, token.ID, false, pre, id); err != nil {
				t.Fatal(err)
			}
			var failures atomic.Int64
			callback := "test:transient-anchor"
			if kind == "anchor-write" {
				DB.Callback().Update().Before("gorm:update").Register(callback, func(tx *gorm.DB) {
					if tx.Statement.Schema != nil && tx.Statement.Schema.Name == "QuotaReservation" {
						if fields, ok := tx.Statement.Dest.(map[string]interface{}); ok && fields["settlement_snapshot"] != nil && failures.Add(1) == 1 {
							tx.AddError(errors.New("temporary anchor write failure"))
						}
					}
				})
				defer DB.Callback().Update().Remove(callback)
			} else {
				DB.Callback().Create().After("gorm:commit_or_rollback_transaction").Register(callback, func(tx *gorm.DB) {
					if tx.Statement.Schema != nil && tx.Statement.Schema.Name == "QuotaSettlement" && failures.Add(1) == 1 {
						tx.AddError(errors.New("commit confirmation lost"))
					}
				})
				defer DB.Callback().Create().Remove(callback)
			}
			entry := &Log{QuotaReservationID: id, AmountUnit: common.MoneyUnitNano, Model: "original", Status: 2}
			intent, err := RecordQuotaSettlement(user.ID, token.ID, false, -pre, 0, entry)
			if err != nil {
				t.Fatal(err)
			}
			if failures.Load() < 1 {
				t.Fatal("failure was not injected")
			}
			if _, _, err := ApplyQuotaSettlement(intent.ID); err != nil {
				t.Fatal(err)
			}
			repeated, err := RecordQuotaSettlement(user.ID, token.ID, false, -pre, 0, entry)
			if err != nil || repeated.ID != intent.ID {
				t.Fatalf("receipt retry: %+v %v", repeated, err)
			}
			if _, claimed, err := ApplyQuotaSettlement(repeated.ID); err != nil || claimed {
				t.Fatalf("second claim: %t %v", claimed, err)
			}
			after, _ := GetUserByID(user.ID)
			if after.Quota != 1000 {
				t.Fatal(fmt.Sprintf("refund mismatch: %+v", after))
			}
			if err := VerifyMoneyLedger(user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestUnconfirmedReservationIsNotAutomaticallyRefunded(t *testing.T) {
	newTestDB(t)
	user, token := newBillingUser(t, 1000)
	id := common.NewNanoReservationID()
	if err := ReserveQuota(user.ID, token.ID, false, 160000, id); err != nil {
		t.Fatal(err)
	}
	if err := DB.Model(&QuotaReservation{}).Where("id = ?", id).UpdateColumn("admitted_at", 1).Error; err != nil {
		t.Fatal(err)
	}
	anchors, err := ListUnmaterializedQuotaSettlements(10)
	if err != nil || len(anchors) != 0 {
		t.Fatalf("in-flight reservation was queued: %+v %v", anchors, err)
	}
	if _, err := MaterializeQuotaSettlement(id); !errors.Is(err, ErrQuotaReservation) {
		t.Fatalf("unknown outcome was invented: %v", err)
	}
	after, _ := GetUserByID(user.ID)
	if after.Quota != 920 {
		t.Fatalf("unknown reservation refunded: %+v", after)
	}
}
