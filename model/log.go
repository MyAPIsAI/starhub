package model

import (
	"gorm.io/gorm"
	"strconv"
	"time"

	"starhub/common"
)

// admissionDayColumn is a SQL expression that resolves to the effective
// day for grouping. Logs written after T30 populate admission_day with
// the UTC midnight of the admission (pre-charge) time; legacy logs with
// admission_day == 0 fall back to created_at (completion time).
const admissionDayColumn = "CASE WHEN admission_day > 0 THEN admission_day ELSE created_at END"

// businessDateColumnExpr returns a SQL expression that resolves to the
// effective business day for grouping. Logs written after T30 populate
// business_date with the UTC midnight of the admission (pre-charge) time;
// legacy logs with business_date == ” fall back to the admission day
// formatted as a date string via the dialect-aware DateFromUnix helper.
func businessDateColumnExpr() string {
	return "CASE WHEN business_date <> '' THEN business_date ELSE " + DateFromUnix(admissionDayColumn) + " END"
}

// Dates have fixed width, so a printable separator is unambiguous and avoids
// NUL bytes, which PostgreSQL text cannot represent.
func dailyUsageMoneyKey(date, dimension string) string {
	if CurrentDialect() == "mysql" {
		return "CONCAT(" + date + ", '/', " + dimension + ")"
	}
	return date + " || '/' || " + dimension
}

const admissionTimeColumn = "CASE WHEN admitted_at > 0 THEN admitted_at ELSE created_at END"

// Modern response timing excludes admission-independent billing timestamps and
// post-response settlement. Legacy values retain their explicit version zero.
const LogResponseDurationSQL = "(CASE WHEN timing_version > 0 THEN response_duration_ms ELSE duration_ms END)"

func (l Log) ResponseDuration() int64 {
	if l.TimingVersion > 0 {
		if l.ResponseDurationMS != nil {
			return *l.ResponseDurationMS
		}
		return 0
	}
	return l.DurationMs
}

// utcMidnight returns the Unix timestamp of the current UTC midnight.
func utcMidnight() int64 {
	now := time.Now().UTC()
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC).Unix()
}

type Log struct {
	BillingExemption           string                         `gorm:"size:32;not null;default:''" json:"billing_exemption,omitempty"`
	AdmissionEvidence          *common.QuotaAdmissionSnapshot `gorm:"serializer:json;type:text" json:"admission_evidence,omitempty"`
	BillingRecoveryStatus      string                         `gorm:"-" json:"billing_recovery_status,omitempty"`
	BillingRecoveryCompletedAt int64                          `gorm:"-" json:"billing_recovery_completed_at,omitempty"`
	TimingVersion              int                            `gorm:"not null;default:0" json:"timing_version"`
	ResponseCompleted          bool                           `gorm:"not null;default:false" json:"response_completed"`
	ResponseDurationMS         *int64                         `json:"response_duration_ms"`
	RequestDurationMS          int64                          `gorm:"not null;default:0" json:"request_duration_ms"`
	BillingRecoveredAt         int64                          `gorm:"not null;default:0" json:"billing_recovered_at"`
	FirstContentMS             *int64                         `json:"first_content_ms"`
	LocalResourceInstanceID    int64                          `gorm:"not null;default:0" json:"local_resource_instance_id,string,omitempty"`
	RequestGroup               string                         `gorm:"size:64;not null;default:''" json:"request_group"`
	CallType                   string                         `gorm:"size:32;not null;default:''" json:"call_type"`
	RequestMode                string                         `gorm:"size:16;not null;default:''" json:"request_mode"`
	RoutingEvidence            string                         `gorm:"type:text;not null;default:''" json:"-"`
	BusinessDaySnapshot
	RequestObserved            bool   `gorm:"not null;default:false" json:"request_observed"`
	AdmissionRejected          bool   `gorm:"not null;default:false" json:"admission_rejected"`
	UpstreamAttempts           int64  `gorm:"not null;default:0" json:"upstream_attempts"`
	HTTPStatus                 int    `gorm:"not null;default:0" json:"http_status"`
	FailureStage               string `gorm:"size:32;not null;default:''" json:"failure_stage"`
	ErrorCode                  string `gorm:"size:128;not null;default:''" json:"error_code"`
	ErrorMessage               string `gorm:"size:512;not null;default:''" json:"error_message"`
	RequestPath                string `gorm:"size:256;not null;default:''" json:"request_path"`
	BillingEvidence            string `gorm:"type:text;not null;default:''" json:"billing_evidence,omitempty"`
	AmountUnit                 string `gorm:"size:24;not null;default:''" json:"amount_unit,omitempty"`
	QuotaRemainderNano         int64  `gorm:"not null;default:0" json:"-"`
	UnfundedQuotaRemainderNano int64  `gorm:"not null;default:0" json:"-"`
	RoutingFallback            bool   `gorm:"not null;default:false" json:"routing_fallback"`
	ActualVendor               string `gorm:"size:128;not null;default:''" json:"actual_vendor"`
	UsageSource                string `gorm:"size:32;not null;default:''" json:"usage_source,omitempty"`
	ID                         int64  `gorm:"primaryKey;autoIncrement" json:"id"`
	UserID                     int64  `gorm:"index;not null;default:0;index:idx_logs_directory_window,priority:1" json:"user_id"`
	TokenID                    int64  `gorm:"index;not null;default:0" json:"token_id"`
	TokenName                  string `gorm:"size:64;not null;default:''" json:"token_name"`
	ChannelID                  int64  `gorm:"index;not null;default:0" json:"channel_id"`
	Model                      string `gorm:"size:128;not null;default:'';index:idx_logs_quality_window,priority:2;index:idx_logs_quality_model,priority:1" json:"model"`
	RequestedModel             string `gorm:"size:128;not null;default:''" json:"requested_model"`
	Protocol                   string `gorm:"size:16;not null;default:''" json:"protocol"`
	RequestID                  string `gorm:"size:64;not null;default:'';index" json:"request_id"`
	UpstreamRequestID          string `gorm:"size:64;not null;default:''" json:"upstream_request_id"`
	PromptTokens               int64  `gorm:"not null;default:0" json:"prompt_tokens"`
	CompletionTokens           int64  `gorm:"not null;default:0" json:"completion_tokens"`
	Quota                      int64  `gorm:"not null;default:0;index:idx_logs_quality_window,priority:5" json:"quota"`
	// UnfundedQuota is the priced usage that could not be collected. Quota
	// records the actual charge; their sum is the full priced usage.
	UnfundedQuota int64  `gorm:"not null;default:0" json:"unfunded_quota"`
	UsedChannels  string `gorm:"size:256;not null;default:''" json:"used_channels"`
	// DurationMs is the upstream response time in milliseconds. Zero
	// when not measured (legacy logs, or fast-path responses).
	DurationMs int64 `gorm:"not null;default:0;index:idx_logs_quality_window,priority:3" json:"duration_ms"`
	// Status is 1=success, 2=failed, 3=cancelled, independent of charge. Defaults to
	// 1 so existing log insertion code that omits the field is correct.
	Status int `gorm:"not null;default:1;index:idx_logs_quality_window,priority:4" json:"status"`
	// AdmissionDay is the UTC date (unix midnight) when the request was
	// admitted (pre-charged), used for cross-day settlement attribution.
	// Streaming requests that span midnight are attributed to the admission
	// day, not the completion day. Zero means legacy logs without admission day.
	AdmissionDay       int64  `gorm:"not null;default:0;index" json:"admission_day"`
	AdmittedAt         int64  `gorm:"not null;default:0;index" json:"admitted_at"`
	QuotaPeriodID      int64  `gorm:"not null;default:0;index" json:"quota_period_id"`
	QuotaReservationID string `gorm:"size:64;not null;default:'';index" json:"quota_reservation_id,omitempty"`
	// PriceVersion records the option revision at billing time, enabling
	// offline recomputation. Zero means legacy logs without version tracking.
	PriceVersion int64 `gorm:"not null;default:0" json:"price_version"`
	// ExactFeeMicroUSD is the precise fee in micro-USD (1 USD = 1,000,000)
	// before rounding to quota. Enables audit reconstruction.
	ExactFeeMicroUSD int64  `gorm:"not null;default:0" json:"exact_fee_micro_usd"`
	ExactFeeNanoUSD  string `gorm:"not null;default:''" json:"exact_fee_nano_usd"`
	CreatedAt        int64  `gorm:"index;autoCreateTime;index:idx_logs_quality_window,priority:1;index:idx_logs_quality_model,priority:2;index:idx_logs_directory_window,priority:2" json:"created_at"`
}

func InsertLog(l *Log) error {
	prepareLog(l)
	return DB.Create(l).Error
}

func prepareLog(l *Log) {
	if l.BusinessDate == "" {
		at := l.AdmittedAt
		if at == 0 {
			at = l.CreatedAt
		}
		l.BusinessDaySnapshot = legacyBusinessDay(at)
	}
	if l.AdmissionDay == 0 {
		if l.CreatedAt > 0 {
			// Derive admission day from the explicit CreatedAt value
			// (used by tests and back-dated entries).
			t := time.Unix(l.CreatedAt, 0).UTC()
			l.AdmissionDay = time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC).Unix()
		} else {
			l.AdmissionDay = utcMidnight()
		}
	}
}

// InsertFailedLog records a failed request without touching quota. It
// sets Status=2 (failed) and Quota=0. The entry is used for service
// quality and error-rate analytics. Only logged when channelID > 0
// to avoid polluting usage counts with pre-channel failures.
func InsertFailedLog(l *Log) error {
	if l == nil || l.ChannelID == 0 {
		return nil
	}
	if l.QuotaReservationID != "" {
		var reservation QuotaReservation
		if err := DB.First(&reservation, "id = ? AND user_id = ? AND token_id = ?", l.QuotaReservationID, l.UserID, l.TokenID).Error; err != nil {
			return err
		}
		// A frozen terminal bill owns both the money and its metering record,
		// even when the foreground could not confirm its durable handoff.
		if reservation.SettlementSnapshot != "" {
			return nil
		}
		l.AdmittedAt, l.QuotaPeriodID = reservation.AdmittedAt, reservation.PeriodID
		assignReservationDay(l, reservation)
		at := time.Unix(reservation.AdmittedAt, 0).UTC()
		l.AdmissionDay = time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, time.UTC).Unix()
	}
	if l.Status != 3 {
		l.Status = 2 // failed
	}
	l.Quota = 0
	l.QuotaRemainderNano = 0
	l.UnfundedQuota = 0
	l.UnfundedQuotaRemainderNano = 0
	if l.BusinessDate == "" {
		at := l.AdmittedAt
		if at == 0 {
			at = l.CreatedAt
		}
		l.BusinessDaySnapshot = legacyBusinessDay(at)
	}
	if l.AdmissionDay == 0 {
		if l.CreatedAt > 0 {
			t := time.Unix(l.CreatedAt, 0).UTC()
			l.AdmissionDay = time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC).Unix()
		} else {
			l.AdmissionDay = utcMidnight()
		}
	}
	return DB.Create(l).Error
}

type DailyUsage struct {
	QuotaNano         string `gorm:"-" json:"quota_nano"`
	UnfundedQuotaNano string `gorm:"-" json:"unfunded_quota_nano"`
	Date              string `json:"date"`
	Requests          int64  `json:"requests"`
	Quota             int64  `json:"quota"`
	UnfundedQuota     int64  `json:"unfunded_quota"`
	PromptTokens      int64  `json:"prompt_tokens"`
	CompletionTokens  int64  `json:"completion_tokens"`
	SuccessCount      int64  `json:"success_count"`
	FailedCount       int64  `json:"failed_count"`
	CancelledCount    int64  `json:"cancelled_count"`
}

func CountLogs(userID int64) (int64, error) {
	q := DB.Model(&Log{})
	if userID > 0 {
		q = q.Where("user_id = ?", userID)
	}
	var total int64
	err := q.Count(&total).Error
	return total, err
}

func SummarizeLogsByDay(userID int64, since int64) ([]DailyUsage, error) {
	rows := []DailyUsage{}
	err := readSnapshot(DB, func(tx *gorm.DB) error {
		query := func() *gorm.DB {
			q := tx.Model(&Log{}).Where(admissionTimeColumn+" >= ?", since)
			if userID > 0 {
				q = q.Where("user_id = ?", userID)
			}
			return q
		}
		date := businessDateColumnExpr()
		if err := query().Select(date + " AS date, COUNT(*) AS requests, SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens, SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS success_count, SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END) AS failed_count, SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END) AS cancelled_count").Group(date).Order("date ASC").Scan(&rows).Error; err != nil {
			return err
		}
		amounts, err := readGroupedLogMoney(query(), date)
		if err != nil {
			return err
		}
		for i := range rows {
			m := usageMoneyAt(amounts, rows[i].Date)
			rows[i].Quota = legacyUsageQuota(&m.Charged)
			rows[i].UnfundedQuota = legacyUsageQuota(&m.Unfunded)
			rows[i].QuotaNano = m.Charged.String()
			rows[i].UnfundedQuotaNano = m.Unfunded.String()
		}
		return nil
	})
	return rows, err
}

// ModelDailyUsage is a per-day per-model usage summary.
type ModelDailyUsage struct {
	SuccessCount      int64  `json:"success_count"`
	FailedCount       int64  `json:"failed_count"`
	CancelledCount    int64  `json:"cancelled_count"`
	QuotaNano         string `gorm:"-" json:"quota_nano"`
	UnfundedQuotaNano string `gorm:"-" json:"unfunded_quota_nano"`
	Date              string `json:"date"`
	Model             string `json:"model"`
	Requests          int64  `json:"requests"`
	Quota             int64  `json:"quota"`
	PromptTokens      int64  `json:"prompt_tokens"`
	CompletionTokens  int64  `json:"completion_tokens"`
}

// SummarizeLogsByModel returns daily usage broken down by model.
func SummarizeLogsByModel(userID int64, since int64) ([]ModelDailyUsage, error) {
	rows := []ModelDailyUsage{}
	err := readSnapshot(DB, func(tx *gorm.DB) error {
		query := func() *gorm.DB {
			q := tx.Model(&Log{}).Where(admissionTimeColumn+" >= ?", since)
			if userID > 0 {
				q = q.Where("user_id = ?", userID)
			}
			return q
		}
		date := businessDateColumnExpr()
		if err := query().Select(date + " AS date, model, COUNT(*) AS requests, SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens, SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS success_count, SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END) AS failed_count, SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END) AS cancelled_count").Group(date + ", model").Order("date ASC, model ASC").Scan(&rows).Error; err != nil {
			return err
		}
		amounts, err := readGroupedLogMoney(query(), dailyUsageMoneyKey(date, "model"))
		if err != nil {
			return err
		}
		for i := range rows {
			m := usageMoneyAt(amounts, rows[i].Date+"/"+rows[i].Model)
			rows[i].Quota = legacyUsageQuota(&m.Charged)
			rows[i].QuotaNano = m.Charged.String()
			rows[i].UnfundedQuotaNano = m.Unfunded.String()
		}
		return nil
	})
	return rows, err
}

// TokenDailyUsage is a per-day per-token usage summary for the
// operational per-key consumption view.
type TokenDailyUsage struct {
	QuotaNano         string `gorm:"-" json:"quota_nano"`
	UnfundedQuotaNano string `gorm:"-" json:"unfunded_quota_nano"`
	Date              string `json:"date"`
	TokenID           int64  `json:"token_id"`
	TokenName         string `json:"token_name"`
	Requests          int64  `json:"requests"`
	Quota             int64  `json:"quota"`
	PromptTokens      int64  `json:"prompt_tokens"`
	CompletionTokens  int64  `json:"completion_tokens"`
}

// SummarizeLogsByToken returns daily usage broken down by token (API key).
// When tokenID > 0 only that token's logs are aggregated; when tokenID == 0
// all tokens for the user are included. The result is ordered by date then
// token id for stable display.
func SummarizeLogsByToken(userID int64, tokenID int64, since int64) ([]TokenDailyUsage, error) {
	rows := []TokenDailyUsage{}
	err := readSnapshot(DB, func(tx *gorm.DB) error {
		query := func() *gorm.DB {
			q := tx.Model(&Log{}).Where(admissionTimeColumn+" >= ?", since)
			if userID > 0 {
				q = q.Where("user_id = ?", userID)
			}
			if tokenID > 0 {
				q = q.Where("token_id = ?", tokenID)
			}
			return q
		}
		date := businessDateColumnExpr()
		if err := query().Select(date + " AS date, token_id, MAX(token_name) AS token_name, COUNT(*) AS requests, SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens").Group(date + ", token_id").Order("date ASC, token_id ASC").Scan(&rows).Error; err != nil {
			return err
		}
		amounts, err := readGroupedLogMoney(query(), dailyUsageMoneyKey(date, "token_id"))
		if err != nil {
			return err
		}
		for i := range rows {
			m := usageMoneyAt(amounts, rows[i].Date+"/"+strconv.FormatInt(rows[i].TokenID, 10))
			rows[i].Quota = legacyUsageQuota(&m.Charged)
			rows[i].QuotaNano = m.Charged.String()
			rows[i].UnfundedQuotaNano = m.Unfunded.String()
		}
		return nil
	})
	return rows, err
}

func ListLogs(userID int64, page, pageSize int64, model string) ([]Log, int64, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 10
	}
	if pageSize > 100 {
		pageSize = 100
	}
	q := DB.Model(&Log{})
	if userID > 0 {
		q = q.Where("user_id = ?", userID)
	}
	if model != "" {
		q = q.Where("model = ?", model)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var logs []Log
	err := q.Order("id DESC").Limit(int(pageSize)).Offset(int((page - 1) * pageSize)).Find(&logs).Error
	return logs, total, err
}

// ListLogsSince returns all logs since the given unix timestamp for a
// user (or all users when userID == 0), ordered newest first. Used by
// the export feature to generate CSV files without pagination limits.
func ListLogsSince(userID int64, since int64, until ...int64) ([]Log, error) {
	q := DB.Model(&Log{}).Where("created_at >= ?", since)
	if len(until) > 0 {
		q = q.Where("created_at < ?", until[0])
	}
	if userID > 0 {
		q = q.Where("user_id = ?", userID)
	}
	var logs []Log
	err := q.Order("id DESC").Limit(MaxExportRows + 1).Find(&logs).Error
	if err == nil && len(logs) > MaxExportRows {
		return nil, ErrExportTooLarge
	}
	return logs, err
}
