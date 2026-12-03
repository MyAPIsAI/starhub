package model

import (
	"errors"
	"fmt"
	"testing"
	"time"

	"gorm.io/gorm"
	"starhub/common"
)

func TestTaskSettlementSharesSubmissionLogAcrossOrderingAndRecovery(t *testing.T) {
	for _, state := range []string{"succeeded", "failed", "cancelled"} {
		for _, observationFirst := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/observation_first=%t", state, observationFirst), func(t *testing.T) {
				newTestDB(t)
				u, token := newBillingUser(t, 1000)
				id := common.NewNanoReservationID()
				if err := ReserveQuota(u.ID, token.ID, false, 100000, id); err != nil {
					t.Fatal(err)
				}
				at := time.Now().Unix() - 60
				observation := &Log{UserID: u.ID, TokenID: token.ID, RequestID: "async-submission", RequestObserved: true, Status: 1, HTTPStatus: 200, UpstreamAttempts: 1, RequestGroup: "frozen-group", RequestPath: "/v1/video/generations", CallType: "video", DurationMs: 25, CreatedAt: at}
				if observationFirst {
					if err := FinalizeRequestLog(observation); err != nil {
						t.Fatal(err)
					}
				}
				task := &Task{RequestID: observation.RequestID, QuotaReservationID: id, Platform: "sora", Status: "submitted", Model: "video", UserID: u.ID, TokenID: token.ID, Quota: 100000, PendingQuota: 60000, PendingStatus: state, SubmitTime: at}
				if err := InsertTask(task); err != nil {
					t.Fatal(err)
				}
				task, err := GetTaskByID(task.ID)
				if err != nil || task.RequestID != observation.RequestID {
					t.Fatal("submission identity was not durable", task, err)
				}
				entry := &Log{Model: "video", Status: 1, AmountUnit: common.MoneyUnitNano}
				if state == "failed" {
					entry.Status = 2
				}
				if state == "cancelled" {
					entry.Status = 3
				}
				if observationFirst {
					name := "test:async_log_failure"
					DB.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
						if tx.Statement.Table == "logs" {
							tx.AddError(errors.New("injected log failure"))
						}
					})
					claimed, err := SettleTaskQuota(task, entry)
					DB.Callback().Update().Remove(name)
					if err == nil || claimed {
						t.Fatal("partial task settlement committed", claimed, err)
					}
					stored, err := GetTaskByID(task.ID)
					if err != nil || stored.PendingStatus != state || stored.Status != "submitted" {
						t.Fatal(stored, err)
					}
				}
				if claimed, err := SettleTaskQuota(task, entry); err != nil || !claimed {
					t.Fatal(claimed, err)
				}
				if !observationFirst {
					if err := FinalizeRequestLog(observation); err != nil {
						t.Fatal(err)
					}
				}
				if claimed, err := SettleTaskQuota(task, entry); err != nil || claimed {
					t.Fatal("settled twice", claimed, err)
				}
				logs, n, err := ListLogs(u.ID, 1, 10, "")
				if err != nil || n != 1 {
					t.Fatal(logs, n, err)
				}
				log := logs[0]
				if log.Status != entry.Status || !log.RequestObserved || log.RequestID != task.RequestID || log.CreatedAt != at || log.DurationMs != 25 || log.RequestGroup != "frozen-group" || log.QuotaReservationID != id || common.QuotaMoney(log.Quota, log.QuotaRemainderNano).Int64() != 60000 {
					t.Fatalf("async facts lost: %+v", log)
				}
				var money []MoneyEntry
				if err := DB.Where("user_id=? AND kind='consumption'", u.ID).Find(&money).Error; err != nil || len(money) != 1 || money[0].LogID != log.ID || money[0].ReservationID != id {
					t.Fatal(money, err)
				}
				if err := VerifyMoneyLedger(u.ID); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}
