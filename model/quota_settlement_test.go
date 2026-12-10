package model

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"starhub/common"
	"sync"
	"sync/atomic"
	"testing"

	"gorm.io/gorm"
)

func TestQuotaSettlementCancellationLeavesFrozenIntentRecoverable(t *testing.T) {
	newTestDB(t)
	user, token := newBillingUser(t, 1000)
	id := common.NewNanoReservationID()
	if err := ReserveQuota(user.ID, token.ID, false, 80, id); err != nil {
		t.Fatal(err)
	}
	intent, err := RecordQuotaSettlement(user.ID, token.ID, false, -30, 50, &Log{QuotaReservationID: id, AmountUnit: common.MoneyUnitNano})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, _, err := ApplyQuotaSettlementContext(ctx, intent.ID); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled application: %v", err)
	}
	if err := VerifyMoneyLedger(user.ID); err != nil {
		t.Fatal(err)
	}
	if _, claimed, err := ApplyQuotaSettlement(intent.ID); err != nil || !claimed {
		t.Fatalf("frozen intent could not recover: claimed=%v err=%v", claimed, err)
	}
	if _, claimed, err := ApplyQuotaSettlement(intent.ID); err != nil || claimed {
		t.Fatalf("duplicate claim: claimed=%v err=%v", claimed, err)
	}
	if err := VerifyMoneyLedger(user.ID); err != nil {
		t.Fatal(err)
	}
}

func TestQuotaSettlementRecoversAcrossRestartExactlyOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settlement.db")
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = CloseDB() })
	user, token := newBillingUser(t, 1000)
	if err := ReserveQuota(user.ID, token.ID, false, 80); err != nil {
		t.Fatal(err)
	}
	entry := &Log{Model: "actual-model", RequestedModel: "myapis-auto", Protocol: "OpenAI", PromptTokens: 20, CompletionTokens: 10, Status: 1, CreatedAt: 1700000000}
	intent, err := RecordQuotaSettlement(user.ID, token.ID, false, 50, 130, entry)
	if err != nil {
		t.Fatal(err)
	}
	entry.Model = "changed-after-recording"
	if err := DB.Callback().Create().Before("gorm:create").Register("test:fail_quota_log", func(tx *gorm.DB) {
		if tx.Statement.Schema != nil && tx.Statement.Schema.Name == "Log" {
			tx.AddError(errors.New("injected log failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := ApplyQuotaSettlement(intent.ID); err == nil {
		t.Fatal("expected log failure")
	}
	pending, err := ListPendingQuotaSettlements(200)
	if err != nil || len(pending) != 1 || pending[0].CompletedAt != 0 {
		t.Fatalf("intent lost: %+v %v", pending, err)
	}
	after, _ := GetUserByID(user.ID)
	if after.Quota != 920 || after.UsedQuota != 0 {
		t.Fatalf("partial settlement moved funds: %+v", after)
	}
	if err := CloseDB(); err != nil {
		t.Fatal(err)
	}
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	var claimed atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, won, err := ApplyQuotaSettlement(intent.ID)
			if err != nil {
				t.Error(err)
			}
			if won {
				claimed.Add(1)
			}
		}()
	}
	wg.Wait()
	if claimed.Load() != 1 {
		t.Fatalf("claims=%d want=1", claimed.Load())
	}
	gotUser, _ := GetUserByID(user.ID)
	gotToken, _ := GetTokenByID(token.ID)
	if gotUser.Quota != 870 || gotUser.UsedQuota != 130 || gotToken.RemainQuota != 870 || gotToken.UsedQuota != 130 {
		t.Fatalf("incorrect recovered balances: user=%+v token=%+v", gotUser, gotToken)
	}
	logs, total, err := ListLogs(user.ID, 1, 10, "")
	if err != nil || total != 1 || len(logs) != 1 {
		t.Fatalf("logs=%+v total=%d err=%v", logs, total, err)
	}
	got := logs[0]
	if got.Model != "actual-model" || got.RequestedModel != "myapis-auto" || got.Protocol != "OpenAI" || got.PromptTokens != 20 || got.CompletionTokens != 10 || got.Quota != 130 || got.CreatedAt != 1700000000 {
		t.Fatalf("frozen accounting metadata changed: %+v", got)
	}
	pending, err = ListPendingQuotaSettlements(200)
	if err != nil || len(pending) != 0 {
		t.Fatalf("completed intent still pending: %+v %v", pending, err)
	}
}

func TestQuotaSettlementRefundAfterTokenDeletion(t *testing.T) {
	newTestDB(t)
	user, token := newBillingUser(t, 1000)
	if err := ReserveQuota(user.ID, token.ID, false, 80); err != nil {
		t.Fatal(err)
	}
	intent, err := RecordQuotaSettlement(user.ID, token.ID, false, -50, 30, &Log{Model: "m", Status: 1})
	if err != nil {
		t.Fatal(err)
	}
	if err := DeleteToken(token.ID); err != nil {
		t.Fatal(err)
	}
	if _, won, err := ApplyQuotaSettlement(intent.ID); err != nil || !won {
		t.Fatalf("deleted token blocked accepted bill: won=%v err=%v", won, err)
	}
	after, _ := GetUserByID(user.ID)
	if after.Quota != 970 || after.UsedQuota != 30 {
		t.Fatalf("owner refund lost: %+v", after)
	}
}

func TestReservationAnchorOwnsRefundAndRetainsFirstFrozenBill(t *testing.T) {
	for _, nano := range []bool{false, true} {
		t.Run(fmt.Sprint(nano), func(t *testing.T) {
			newTestDB(t)
			user, token := newBillingUser(t, 1000)
			id := "anchored-refund"
			pre := int64(80)
			unit := ""
			if nano {
				id = common.NewNanoReservationID()
				pre *= common.NanoPerLegacyQuota
				unit = common.MoneyUnitNano
			}
			if err := ReserveQuota(user.ID, token.ID, false, pre, id); err != nil {
				t.Fatal(err)
			}
			failure := errors.New("intent storage unavailable")
			callback := "test:anchor-intent-failure"
			DB.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
				if tx.Statement.Schema != nil && tx.Statement.Schema.Name == "QuotaSettlement" {
					tx.AddError(failure)
				}
			})
			entry := &Log{QuotaReservationID: id, AmountUnit: unit, Model: "first", Status: 2, PromptTokens: 2000, BillingEvidence: "original-frozen-evidence"}
			if _, err := RecordQuotaSettlement(user.ID, token.ID, false, -pre, 0, entry); !QuotaSettlementRecorded(err) || !errors.Is(err, failure) {
				t.Fatalf("lost durable ownership or cause: %v", err)
			}
			anchors, err := ListUnmaterializedQuotaSettlements(10)
			if err != nil || len(anchors) != 1 {
				t.Fatalf("anchors: %+v %v", anchors, err)
			}
			if err := InsertFailedLog(&Log{UserID: user.ID, TokenID: token.ID, ChannelID: 1, QuotaReservationID: id, Model: "fallback"}); err != nil {
				t.Fatal(err)
			}
			if err := ReleaseQuota(user.ID, token.ID, false, pre, id); !errors.Is(err, ErrQuotaReservation) {
				t.Fatalf("direct refund took frozen reservation: %v", err)
			}
			if err := ReserveQuota(user.ID, token.ID, false, 1, id); !errors.Is(err, ErrQuotaReservation) {
				t.Fatalf("top-up changed frozen reservation: %v", err)
			}
			DB.Callback().Create().Remove(callback)
			replacement := *entry
			replacement.Model = "replacement"
			replacement.BillingEvidence = "changed"
			intent, err := RecordQuotaSettlement(user.ID, token.ID, false, 0, pre, &replacement)
			if err != nil || intent.Actual != 0 {
				t.Fatalf("replaced terminal price: %+v %v", intent, err)
			}
			if _, _, err := ApplyQuotaSettlement(intent.ID); err != nil {
				t.Fatal(err)
			}
			after, _ := GetUserByID(user.ID)
			if after.Quota != 1000 || after.UsedQuota != 0 {
				t.Fatalf("refund failed: %+v", after)
			}
			logs, total, err := ListLogs(user.ID, 1, 10, "")
			if err != nil || total != 1 || logs[0].Model != "first" || logs[0].PromptTokens != 2000 || logs[0].BillingEvidence != "original-frozen-evidence" {
				t.Fatalf("lost original facts: %+v %v", logs, err)
			}
			if err := VerifyMoneyLedger(user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}
