package model

import (
	"encoding/json"
	"errors"
	"math/big"
	"slices"
	"starhub/common"
	"strings"
	"time"

	"gorm.io/gorm"
)

var ErrTaskNotFound = errors.New("task not found")

// Task is one asynchronous platform job (video generation, music, ...)
// following the submit-and-poll lifecycle of P3.3. Quota holds the
// pre-charge reserved at submit; the terminal poll settles the difference.
// n2 admission IDs store nano-USD; earlier IDs retain legacy quota ticks.
type Task struct {
	BillingStatus      string `gorm:"size:32;not null;default:'';index" json:"billing_status,omitempty"`
	BillingError       string `gorm:"size:128;not null;default:''" json:"billing_error,omitempty"`
	BillingRefund      bool   `gorm:"not null;default:false" json:"-"`
	UsageDeadline      int64  `gorm:"not null;default:0;index" json:"usage_deadline,omitempty"`
	RequestID          string `gorm:"size:128;not null;default:'';index" json:"-"`
	QuotaReservationID string `gorm:"size:64;not null;default:''" json:"-"`
	ID                 int64  `gorm:"primaryKey;autoIncrement" json:"id"`
	TaskPluginID       int64  `gorm:"not null;default:0;index" json:"task_plugin_id"`
	TaskID             string `gorm:"size:128;not null;default:'';index" json:"task_id"`
	Platform           string `gorm:"size:32;not null;default:''" json:"platform"`
	Action             string `gorm:"size:32;not null;default:''" json:"action"`
	Status             string `gorm:"size:32;not null;default:'submitted';index" json:"status"`
	Progress           int    `gorm:"not null;default:0" json:"progress"`
	Model              string `gorm:"size:128;not null;default:''" json:"model"`
	RequestedModel     string `gorm:"size:128;not null;default:''" json:"requested_model"`
	Protocol           string `gorm:"size:16;not null;default:''" json:"protocol"`
	UserID             int64  `gorm:"index;not null;default:0" json:"user_id"`
	TokenID            int64  `gorm:"not null;default:0" json:"token_id"`
	TokenName          string `gorm:"size:64;not null;default:''" json:"token_name"`
	// TokenUnlimited snapshots the token's unlimited flag at submit so the
	// terminal settlement (which may happen days later) still skips the
	// token balance correctly.
	TokenUnlimited bool  `gorm:"not null;default:false" json:"token_unlimited"`
	ChannelID      int64 `gorm:"not null;default:0" json:"channel_id"`
	// KeyIndex stores the upstream key index used at submission so the
	// terminal poll reuses the same account instead of re-selecting.
	KeyIndex int    `gorm:"not null;default:0" json:"key_index"`
	Group    string `gorm:"size:64;not null;default:'default'" json:"group"`
	// UserGroup snapshots the user's own group at submit so the terminal
	// settlement (which may happen days later) still applies the group x
	// group matrix multiplier correctly.
	UserGroup          string `gorm:"size:64;not null;default:''" json:"user_group"`
	Quota              int64  `gorm:"not null;default:0" json:"quota"`
	RequestMeta        string `gorm:"type:text;not null;default:''" json:"request_meta"`
	PricingMeta        string `gorm:"type:text;not null;default:''" json:"pricing_meta"`
	ResultMeta         string `gorm:"type:text;not null;default:''" json:"result_meta"`
	FailReason         string `gorm:"size:512;not null;default:''" json:"fail_reason"`
	SubmitTime         int64  `gorm:"autoCreateTime" json:"submit_time"`
	UpdateTime         int64  `gorm:"autoUpdateTime" json:"update_time"`
	CompleteTime       int64  `gorm:"not null;default:0" json:"complete_time"`
	LastPollTime       int64  `gorm:"not null;default:0;index" json:"-"`
	PluginMissingCount int    `gorm:"not null;default:0" json:"-"`
	PluginMissingTime  int64  `gorm:"not null;default:0" json:"-"`
	// Pending settlement is a durable intent. It survives process interruption
	// and upstream result expiry without committing a terminal task prematurely.
	PendingStatus     string `gorm:"size:32;not null;default:''" json:"-"`
	PendingQuota      int64  `gorm:"not null;default:0" json:"-"`
	PendingFailReason string `gorm:"size:512;not null;default:''" json:"-"`
	PendingResultMeta string `gorm:"type:text;not null;default:''" json:"-"`
}

func InsertTask(t *Task) error {
	p, err := ActiveRegionRuntime()
	if err != nil {
		return err
	}
	if !p.AsyncContentAllowed {
		return errors.New("region disallows asynchronous content storage")
	}
	return DB.Create(t).Error
}

// InsertTaskForChannel protects the captured connection before any native submit.
func InsertTaskForChannel(task *Task, expected *Channel) error {
	p, err := ActiveRegionRuntime()
	if err != nil {
		return err
	}
	if !p.AsyncContentAllowed {
		return errors.New("region disallows asynchronous content storage")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		// Acquire the writer before checking the connection to serialize channel edits.
		if err := tx.Create(task).Error; err != nil {
			return err
		}
		var current Channel
		if err := tx.First(&current, "id = ?", expected.ID).Error; err != nil {
			return err
		}
		if task.ChannelID != current.ID || current.Type != expected.Type || current.Key != expected.Key || current.BaseURL != expected.BaseURL || current.Status != common.ChannelStatusEnabled || !slices.Contains(SplitList(current.Models), task.Model) || !slices.Contains(ChannelGroups(&current), task.Group) || current.KeyStatuses()[max(task.KeyIndex, 0)] != common.StatusEnabled {
			return errors.New("task channel changed before submission")
		}
		return nil
	})
}

func GetTaskByID(id int64) (*Task, error) {
	var t Task
	err := DB.First(&t, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrTaskNotFound
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

// ListPendingTasks rotates least recently attempted tasks first, so failures
// cannot permanently occupy a limited background polling batch.
func ListPendingTasks(limit int) ([]Task, error) {
	if limit <= 0 || limit > 1000 {
		limit = 100
	}
	var tasks []Task
	err := DB.Where(PendingTaskSQL).
		Order("last_poll_time ASC, id ASC").Limit(limit).Find(&tasks).Error
	return tasks, err
}

func TouchTaskPoll(id int64) error {
	return DB.Model(&Task{}).Where("id = ? AND "+PendingTaskSQL, id).UpdateColumn("last_poll_time", time.Now().UnixNano()).Error
}

// UpdateTaskProgress refreshes the mutable state of a still-active task.
func UpdateTaskProgress(id int64, status string, progress int, resultMeta string) error {
	updates := map[string]any{"update_time": time.Now().Unix()}
	if status != "" {
		updates["status"] = status
	}
	if progress >= 0 {
		updates["progress"] = progress
	}
	if resultMeta != "" {
		updates["result_meta"] = resultMeta
	}
	return DB.Model(&Task{}).Where("id = ? AND pending_status = '' AND status NOT IN ?", id, []string{"succeeded", "failed", "cancelled"}).Updates(updates).Error
}

// RecordTaskSettlement freezes the first terminal result and its price before
// settlement. Concurrent pollers cannot replace an already-recorded intent.
func RecordTaskSettlement(id int64, status, reason, result string, actual int64, progress ...int) (*Task, error) {
	if actual < 0 || (status != "succeeded" && status != "failed" && status != "cancelled") {
		return nil, errors.New("invalid task settlement intent")
	}
	updates := map[string]any{
		"pending_status": status, "pending_quota": actual,
		"pending_fail_reason": truncateForColumn(reason, 512), "pending_result_meta": result,
		"update_time": time.Now().Unix(),
	}
	if len(progress) > 0 {
		updates["progress"] = min(100, max(0, progress[0]))
	}
	err := DB.Model(&Task{}).Where("id = ? AND pending_status = '' AND "+PendingTaskSQL, id).Updates(updates).Error
	if err != nil {
		return nil, err
	}
	return GetTaskByID(id)
}

var errTaskAlreadySettled = errors.New("task already settled")

// SettleTaskQuota commits the terminal state, refund/charge, counters and log
// together. On failure the durable intent stays pending for a later retry.
func SettleTaskQuota(task *Task, entry *Log) (bool, error) {
	if task.PendingQuota < 0 || (task.PendingStatus != "succeeded" && task.PendingStatus != "failed" && task.PendingStatus != "cancelled") {
		return false, errors.New("task has no settlement intent")
	}
	entry.QuotaReservationID = task.QuotaReservationID
	if task.RequestID != "" {
		entry.RequestID = task.RequestID
		entry.CreatedAt = task.SubmitTime
	}
	err := settleQuota(task.UserID, task.TokenID, task.TokenUnlimited,
		task.PendingQuota-task.Quota, task.PendingQuota, entry, func(tx *gorm.DB) error {
			res := tx.Model(&Task{}).Where("id = ? AND pending_status = ? AND pending_quota = ? AND "+PendingTaskSQL, task.ID, task.PendingStatus, task.PendingQuota).Updates(map[string]any{
				"status": task.PendingStatus, "progress": task.Progress, "fail_reason": task.PendingFailReason,
				"billing_status": gorm.Expr("CASE WHEN billing_status = '' THEN '' WHEN billing_refund = ? OR (billing_status = 'reserved' AND pending_status <> 'succeeded') THEN 'refunded' ELSE 'settled' END", true),
				"result_meta":    task.PendingResultMeta, "complete_time": gorm.Expr("CASE WHEN billing_status <> '' AND complete_time > 0 THEN complete_time ELSE ? END", time.Now().Unix()), "update_time": time.Now().Unix(),
				"pending_status": "", "pending_quota": 0, "pending_fail_reason": "", "pending_result_meta": "",
			})
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 0 {
				return errTaskAlreadySettled
			}
			return updateBackgroundResponseReference(tx, task)
		})
	if errors.Is(err, errTaskAlreadySettled) {
		return false, nil
	}
	return err == nil, err
}

// ClaimTaskFinalize atomically moves an active task to a terminal status.
// This state-only helper does not settle money. Monetary finalization must use
// RecordTaskSettlement and SettleTaskQuota to keep the terminal state atomic.
func ClaimTaskFinalize(id int64, status, failReason, resultMeta string) (bool, error) {
	updates := map[string]any{
		"status":        status,
		"complete_time": time.Now().Unix(),
		"update_time":   time.Now().Unix(),
	}
	if failReason != "" {
		updates["fail_reason"] = truncateForColumn(failReason, 512)
	}
	if resultMeta != "" {
		updates["result_meta"] = resultMeta
	}
	res := DB.Model(&Task{}).
		Where("id = ? AND status NOT IN ?", id, []string{"succeeded", "failed", "cancelled"}).
		Updates(updates)
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected > 0, nil
}

func truncateForColumn(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}

// CompleteTaskSubmission binds the upstream task ID and advances a native
// (non-plugin) task from "submitting" to "submitted". It guards against
// overwriting an already-completed admission.
func CompleteTaskSubmission(id int64, upstreamID string) error {
	if strings.TrimSpace(upstreamID) == "" || len(upstreamID) > 128 {
		return errors.New("invalid upstream task id")
	}
	result := DB.Model(&Task{}).Where("id = ? AND task_plugin_id = 0 AND task_id = '' AND status = ? AND pending_status = ''",
		id, TaskStatusSubmitting).
		Updates(map[string]any{"task_id": upstreamID, "status": "submitted", "update_time": time.Now().Unix()})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("task submission is no longer active")
	}
	return nil
}

// RecordTaskSubmissionFailure marks a native (non-plugin) task in
// "submitting" status as failed so the durable settlement can refund the
// pre-charge. It is the native-task counterpart of RecordPluginSubmissionFailure.
func RecordTaskSubmissionFailure(id int64, reason string) (*Task, error) {
	err := DB.Model(&Task{}).Where("id = ? AND task_plugin_id = 0 AND status = ? AND pending_status = ''",
		id, TaskStatusSubmitting).
		Updates(map[string]any{"pending_status": "failed", "pending_quota": 0,
			"pending_fail_reason": truncateForColumn(reason, 512), "update_time": time.Now().Unix()}).Error
	if err != nil {
		return nil, err
	}
	return GetTaskByID(id)
}

// SumPendingTaskQuota returns the total pre-charge held by non-terminal tasks
// for the given token. It lets quota edits account for in-flight reservations
// so the cumulative limit (remain + used) does not silently inflate when
// pending tasks settle.
func SumPendingTaskQuota(tx *gorm.DB, tokenID int64) (int64, error) {
	money, err := SumPendingTaskMoney(tx, tokenID)
	if err != nil {
		return 0, err
	}
	whole, _, err := common.NanoQuotaParts(money)
	return whole, err
}

func SumPendingTaskMoney(tx *gorm.DB, tokenID int64) (*big.Int, error) {
	if tx == nil {
		tx = DB
	}
	rows, err := tx.Model(&Task{}).Select("quota, quota_reservation_id").Where("token_id = ? AND "+PendingTaskSQL, tokenID).Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	total := new(big.Int)
	for rows.Next() {
		var amount int64
		var reservation string
		if err := rows.Scan(&amount, &reservation); err != nil {
			return nil, err
		}
		value := common.QuotaMoney(amount, 0)
		if common.IsNanoReservationID(reservation) {
			value.SetInt64(amount)
		}
		total.Add(total, value)
	}
	return total, rows.Err()
}

// TaskOutputURLs extracts the output URLs of the stored result meta (best
// effort: the view layer only).
func TaskOutputURLs(resultMeta string) []string {
	if !strings.Contains(resultMeta, "outputs") {
		return nil
	}
	var parsed struct {
		Outputs []string `json:"outputs"`
	}
	if err := json.Unmarshal([]byte(resultMeta), &parsed); err != nil {
		return nil
	}
	return parsed.Outputs
}
