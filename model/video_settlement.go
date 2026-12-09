package model

import (
	"errors"
	"time"

	"gorm.io/gorm"
)

// PendingTaskSQL includes delivered videos whose money movement is unfinished.
const PendingTaskSQL = "(status NOT IN ('succeeded','failed','cancelled') OR billing_status IN ('reserved','awaiting_usage','settling'))"

func TaskBillingPending(task *Task) bool {
	return task.BillingStatus == "reserved" || task.BillingStatus == "awaiting_usage" || task.BillingStatus == "settling"
}

func WaitVideoUsage(id int64, status, reason, metadata string, wait int, code, expectedResult string) (*Task, error) {
	deadline := time.Now().Add(time.Duration(wait) * time.Second).Unix()
	err := DB.Model(&Task{}).Where("id = ? AND pending_status = '' AND (billing_status = 'reserved' OR (billing_status = 'awaiting_usage' AND result_meta = ?)) AND (status NOT IN ('succeeded','failed','cancelled') OR status = ?)", id, expectedResult, status).Updates(map[string]any{
		"status": status, "progress": 100, "fail_reason": reason, "result_meta": metadata, "billing_status": "awaiting_usage", "billing_error": code,
		"usage_deadline": gorm.Expr("CASE WHEN usage_deadline = 0 THEN ? ELSE usage_deadline END", deadline),
		"complete_time":  gorm.Expr("CASE WHEN complete_time = 0 THEN ? ELSE complete_time END", time.Now().Unix()), "update_time": time.Now().Unix(),
	}).Error
	if err != nil {
		return nil, err
	}
	return GetTaskByID(id)
}

// PrepareVideoSettlement freezes the first charge/refund intent under a CAS.
func PrepareVideoSettlement(id int64, status, reason, metadata string, actual int64, refund bool, code string) (*Task, error) {
	if actual < 0 || (status != "succeeded" && status != "failed" && status != "cancelled") {
		return nil, errors.New("invalid video settlement")
	}
	err := DB.Model(&Task{}).Where("id = ? AND pending_status = '' AND billing_status IN ? AND (status NOT IN ('succeeded','failed','cancelled') OR status = ?)", id, []string{"reserved", "awaiting_usage"}, status).Updates(map[string]any{
		"pending_status": status, "pending_quota": actual, "pending_fail_reason": reason, "pending_result_meta": metadata,
		"status": status, "result_meta": metadata, "fail_reason": reason, "complete_time": gorm.Expr("CASE WHEN complete_time = 0 THEN ? ELSE complete_time END", time.Now().Unix()),
		"billing_status": "settling", "billing_refund": refund, "billing_error": code, "progress": 100, "update_time": time.Now().Unix(),
	}).Error
	if err != nil {
		return nil, err
	}
	return GetTaskByID(id)
}
