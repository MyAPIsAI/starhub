package model

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

type LogFilters struct {
	AdminDetails bool
	HTTPStatus   int
	FailureStage string
	Admission    string
	ActualModel  *string
	ExactGroup   *string
	TokenID      int64
	Group        string
	Vendor       string
	CallType     string
	RequestMode  string
	UserID       int64
	Model        string
	Status       int
	From         int64
	Until        int64
	Query        string
}

func ListFilteredLogsForExport(ctx context.Context, filters LogFilters) ([]Log, error) {
	var rows []Log
	err := filteredLogQuery(DB.WithContext(ctx), filters).Order("id DESC").Limit(MaxExportRows + 1).Find(&rows).Error
	if err == nil && len(rows) > MaxExportRows {
		return nil, ErrExportTooLarge
	}
	return rows, err
}

type LogPageSummary struct {
	ChargedNano                string `json:"charged_nano"`
	Client429Count             int64  `json:"client_429_count"`
	AccountConcurrencyRejected int64  `json:"account_concurrency_rejected"`
	ReplicaConcurrencyRejected int64  `json:"replica_concurrency_rejected"`
	Upstream429Attempts        int64  `json:"upstream_429_attempts"`
	RetriedSuccessRequests     int64  `json:"retried_success_requests"`
	UnloggedRequests           *int64 `json:"unlogged_requests,omitempty"`
	ObservedRequests           int64  `json:"observed_requests"`
	RejectedRequests           int64  `json:"rejected_requests"`
	UpstreamAttempts           int64  `json:"upstream_attempts"`
	HistoricalRequests         int64  `json:"historical_requests"`
	SuccessCount               int64  `json:"success_count"`
	FailedCount                int64  `json:"failed_count"`
	CancelledCount             int64  `json:"cancelled_count"`
}

// ListFilteredLogs applies authorization and filters before pagination and totals.
func ListFilteredLogs(ctx context.Context, filters LogFilters, page, pageSize int64) ([]Log, int64, LogPageSummary, error) {
	page = max(1, min(page, 1000000000))
	pageSize = max(1, min(pageSize, 100))
	rows := []Log{}
	var total int64
	var summary LogPageSummary
	err := readSnapshot(DB.WithContext(ctx), func(tx *gorm.DB) error {
		query := func() *gorm.DB {
			return filteredLogQuery(tx, filters)
		}
		if err := query().Count(&total).Error; err != nil {
			return err
		}
		if err := query().Select(`
			COALESCE(SUM(CASE WHEN http_status = 429 THEN 1 ELSE 0 END), 0) AS client429_count,
			COALESCE(SUM(CASE WHEN error_code = 'account_concurrency_exceeded' THEN 1 ELSE 0 END), 0) AS account_concurrency_rejected,
			COALESCE(SUM(CASE WHEN error_code = 'platform_concurrency_exceeded' THEN 1 ELSE 0 END), 0) AS replica_concurrency_rejected,
			COALESCE(SUM(CASE WHEN status = 1 AND upstream_attempts > 1 THEN 1 ELSE 0 END), 0) AS retried_success_requests,
			COALESCE(SUM(CASE WHEN request_observed = TRUE THEN 1 ELSE 0 END), 0) AS observed_requests,
			COALESCE(SUM(CASE WHEN request_observed = TRUE AND admission_rejected = TRUE THEN 1 ELSE 0 END), 0) AS rejected_requests,
			COALESCE(SUM(CASE WHEN request_observed = TRUE THEN upstream_attempts ELSE 0 END), 0) AS upstream_attempts,
			COALESCE(SUM(CASE WHEN request_observed = FALSE THEN 1 ELSE 0 END), 0) AS historical_requests,
			COALESCE(SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END), 0) AS success_count,
			COALESCE(SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END), 0) AS failed_count,
			COALESCE(SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END), 0) AS cancelled_count`).Scan(&summary).Error; err != nil {
			return err
		}
		amounts, err := readGroupedLogMoney(query(), "'all'")
		if err != nil {
			return err
		}
		summary.ChargedNano = usageMoneyAt(amounts, "all").Charged.String()
		if err := tx.Table("upstream_events").Where("kind = 'attempt' AND sent = TRUE AND status = 429").Where("request_id IN (?)", query().Select("request_id")).Count(&summary.Upstream429Attempts).Error; err != nil {
			return err
		}
		// Unattributed missing logs can only be measured in an unfiltered admin
		// window. They cannot be assigned to a user, model, status or API key.
		if filters.UserID == 0 && filters.Model == "" && filters.ActualModel == nil && filters.TokenID == 0 && filters.Group == "" && filters.ExactGroup == nil && filters.Vendor == "" && filters.CallType == "" && filters.RequestMode == "" && filters.Status == 0 && filters.Query == "" && filters.HTTPStatus == 0 && filters.FailureStage == "" && filters.Admission == "" {
			var missing int64
			q := tx.Model(&EventAuditRequest{}).Where("NOT EXISTS (SELECT 1 FROM logs WHERE logs.request_id = event_audit_requests.request_id)").Where("completed_at > 0 OR started_at < ?", time.Now().Add(-10*time.Minute).Unix())
			if filters.From > 0 {
				q = q.Where("started_at >= ?", filters.From)
			}
			if filters.Until > 0 {
				q = q.Where("started_at < ?", filters.Until)
			}
			if err := q.Count(&missing).Error; err != nil {
				return err
			}
			summary.UnloggedRequests = &missing
		}
		if err := query().Order("id DESC").Limit(int(pageSize)).Offset(int((page - 1) * pageSize)).Find(&rows).Error; err != nil {
			return err
		}
		return projectBillingRecovery(tx, rows)
	})
	return rows, total, summary, err
}

// FinalizeRequestLog enriches the billing row without changing its monetary facts.
// Requests that never reached settlement receive a separate, uncharged row.
func FinalizeRequestLog(entry *Log) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		return finalizeRequestLogTx(tx, entry)
	})
}

func finalizeRequestLogTx(tx *gorm.DB, entry *Log) error {
	// Use the same user write lock as settlement before looking up a row.
	if entry.UserID > 0 {
		if err := tx.Model(&User{}).Where("id = ?", entry.UserID).UpdateColumn("quota", gorm.Expr("quota")).Error; err != nil {
			return err
		}
	}
	var existing Log
	err := tx.Where("request_id = ? AND user_id = ? AND token_id = ?", entry.RequestID, entry.UserID, entry.TokenID).First(&existing).Error
	if entry.RequestID == "" || errors.Is(err, gorm.ErrRecordNotFound) {
		if entry.UsageSource == "" {
			entry.UsageSource = "unknown"
		}
		prepareLog(entry)
		return tx.Create(entry).Error
	}
	if err != nil {
		return err
	}
	mergeRequestObservation(&existing, entry)
	if existing.ErrorCode == "settlement_failed" && existing.QuotaReservationID != "" {
		var settled []QuotaSettlement
		if err := tx.Select("completed_at").Where("reservation_id = ? AND completed_at > 0", existing.QuotaReservationID).Limit(1).Find(&settled).Error; err != nil {
			return err
		}
		if len(settled) == 1 {
			existing.BillingRecoveredAt = settled[0].CompletedAt
		}
	}
	return tx.Save(&existing).Error
}

// mergeRequestObservation never replaces monetary or frozen metering fields.
func mergeRequestObservation(bill, observation *Log) {
	if bill.FailureStage != "billing" {
		status := observation.Status
		if bill.Status != 1 && status == 1 {
			status = bill.Status
		}
		bill.Status = status
		bill.FailureStage, bill.ErrorCode, bill.ErrorMessage = observation.FailureStage, observation.ErrorCode, observation.ErrorMessage
		if status != 1 && bill.ErrorCode == "" {
			bill.FailureStage, bill.ErrorCode, bill.ErrorMessage = "response", "request_failed", "Request did not complete."
		}
	}
	bill.RoutingEvidence = observation.RoutingEvidence
	if observation.AdmissionEvidence != nil {
		bill.AdmissionEvidence = observation.AdmissionEvidence
	}
	bill.UpstreamRequestID = observation.UpstreamRequestID
	bill.RoutingFallback = bill.RoutingFallback || observation.RoutingFallback
	if bill.DurationMs == 0 {
		bill.DurationMs = observation.DurationMs
	}
	bill.RequestObserved = true
	bill.AdmissionRejected = observation.AdmissionRejected
	bill.UpstreamAttempts, bill.HTTPStatus = observation.UpstreamAttempts, observation.HTTPStatus
	bill.RequestPath = observation.RequestPath
	bill.LocalResourceInstanceID = observation.LocalResourceInstanceID
	bill.RequestGroup, bill.CallType, bill.RequestMode = observation.RequestGroup, observation.CallType, observation.RequestMode
	bill.FirstContentMS = observation.FirstContentMS
	if observation.TimingVersion > 0 {
		bill.TimingVersion = observation.TimingVersion
		bill.ResponseCompleted = observation.ResponseCompleted
		bill.ResponseDurationMS = observation.ResponseDurationMS
		bill.RequestDurationMS = observation.RequestDurationMS
	}
	if observation.UsageSource != "" && (bill.UsageSource == "" || observation.UsageSource != "unknown") {
		bill.UsageSource = observation.UsageSource
	}
}

// persistSettlementLog joins a prior uncharged observation inside the money
// transaction. The user write lock serializes it with FinalizeRequestLog.
func persistSettlementLog(tx *gorm.DB, entry *Log) error {
	if entry.RequestID == "" {
		return tx.Create(entry).Error
	}
	var existing Log
	err := tx.Where("request_id = ? AND user_id = ? AND token_id = ?", entry.RequestID, entry.UserID, entry.TokenID).First(&existing).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return tx.Create(entry).Error
	}
	if err != nil {
		return err
	}
	if !existing.RequestObserved || existing.QuotaReservationID != "" || existing.BillingEvidence != "" || existing.Quota != 0 || existing.QuotaRemainderNano != 0 {
		return ErrMoneyConflict
	}
	var linked int64
	if err := tx.Model(&MoneyEntry{}).Where("log_id = ?", existing.ID).Count(&linked).Error; err != nil {
		return err
	}
	if linked != 0 {
		return ErrMoneyConflict
	}
	mergeRequestObservation(entry, &existing)
	if existing.ErrorCode == "settlement_failed" {
		entry.BillingRecoveredAt = time.Now().Unix()
	}
	entry.ID = existing.ID
	entry.CreatedAt = existing.CreatedAt
	return tx.Save(entry).Error
}

func filteredLogQuery(db *gorm.DB, filters LogFilters) *gorm.DB {
	q := relayLogScope(db.Model(&Log{}))
	if filters.HTTPStatus > 0 {
		q = q.Where("http_status = ?", filters.HTTPStatus)
	}
	if filters.FailureStage != "" {
		q = q.Where("failure_stage = ?", filters.FailureStage)
	}
	if filters.Admission == "rejected" {
		q = q.Where("admission_rejected = TRUE")
	}
	if filters.Admission == "sent" {
		q = q.Where("upstream_attempts > 0")
	}
	if filters.UserID > 0 {
		q = q.Where("user_id = ?", filters.UserID)
	}
	if filters.ActualModel != nil {
		q = q.Where("model = ?", *filters.ActualModel)
	}
	if filters.ExactGroup != nil {
		q = q.Where("request_group = ?", *filters.ExactGroup)
	}
	if filters.Model != "" {
		q = q.Where("model = ? OR requested_model = ?", filters.Model, filters.Model)
	}
	if filters.Status > 0 {
		q = q.Where("status = ?", filters.Status)
	}
	if filters.From > 0 {
		q = q.Where("created_at >= ?", filters.From)
	}
	if filters.Until > 0 {
		q = q.Where("created_at < ?", filters.Until)
	}
	if filters.Query != "" {
		term := "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(filters.Query)) + "%"
		condition := "(LOWER(model) LIKE ? ESCAPE '!' OR LOWER(requested_model) LIKE ? ESCAPE '!' OR LOWER(request_id) LIKE ? ESCAPE '!' OR LOWER(error_code) LIKE ? ESCAPE '!')"
		args := []any{term, term, term, term}
		condition = "(" + condition + " OR LOWER(token_name) LIKE ? ESCAPE '!')"
		args = append(args, term)
		if filters.AdminDetails {
			condition = "(" + condition + " OR user_id IN (SELECT id FROM users WHERE LOWER(username) LIKE ? ESCAPE '!') OR channel_id IN (SELECT id FROM channels WHERE LOWER(name) LIKE ? ESCAPE '!') OR LOWER(routing_evidence) LIKE ? ESCAPE '!')"
			args = append(args, term, term, term)
		}
		if id, err := strconv.ParseInt(strings.TrimPrefix(filters.Query, "log_"), 10, 64); err == nil && id > 0 {
			condition = "(" + condition + " OR id = ?)"
			args = append(args, id)
			if !strings.HasPrefix(filters.Query, "log_") {
				condition = "(" + condition + " OR token_id = ?)"
				args = append(args, id)
				if filters.AdminDetails {
					condition = "(" + condition + " OR user_id = ? OR channel_id = ?)"
					args = append(args, id, id)
				}
			}
		}
		q = q.Where(condition, args...)
	}
	if filters.TokenID > 0 {
		q = q.Where("token_id = ?", filters.TokenID)
	}
	for column, value := range map[string]string{"request_group": filters.Group, "actual_vendor": filters.Vendor, "call_type": filters.CallType, "request_mode": filters.RequestMode} {
		if value != "" {
			q = q.Where(column+" = ?", value)
		}
	}
	return q
}

// relayLogScope excludes historical Playground control requests recorded before
// admission logging distinguished management actions from model invocations.
func relayLogScope(db *gorm.DB) *gorm.DB {
	return db.Where(`(request_path NOT LIKE '/api/playground/%' OR
		request_path LIKE '/api/playground/%/chat/completions' OR
		request_path LIKE '/api/playground/%/responses' OR
		request_path LIKE '/api/playground/%/messages' OR
		request_path LIKE '/api/playground/%/gemini/_%:generateContent' OR
		request_path LIKE '/api/playground/%/gemini/_%:streamGenerateContent' OR
		request_path LIKE '/api/playground/%/gemini/generateContent' OR
		request_path LIKE '/api/playground/%/gemini/streamGenerateContent')`)
}
