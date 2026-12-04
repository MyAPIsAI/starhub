package model

import (
	"fmt"
	"math/big"
	"time"
)

// ServiceQualityMetric is a per-model quality summary computed from the
// Log table. It mirrors the headline SLA indicators from the resource
// project's Metric15m / ModelMetric15m models, simplified to what the
// StarHub Log table can provide.
type ServiceQualityMetric struct {
	TotalQuotaNano string  `gorm:"-" json:"total_quota_nano"`
	Model          string  `json:"model"`
	TotalRequests  int64   `json:"total_requests"`
	SuccessCount   int64   `json:"success_count"`
	FailedCount    int64   `json:"failed_count"`
	SuccessRate    float64 `json:"success_rate"` // 0.0–1.0
	AvgDurationMs  int64   `json:"avg_duration_ms"`
	P95DurationMs  int64   `json:"p95_duration_ms"`
	TotalQuota     int64   `json:"total_quota"`
	ErrorRate      float64 `json:"error_rate"` // 0.0–1.0
}

// ServiceQualityDailyMetric is one day's quality summary for a single
// model (or the overall aggregate when Model is empty).
type ServiceQualityDailyMetric struct {
	Date          string  `json:"date"` // "2006-01-02"
	Model         string  `json:"model"`
	TotalRequests int64   `json:"total_requests"`
	SuccessCount  int64   `json:"success_count"`
	FailedCount   int64   `json:"failed_count"`
	SuccessRate   float64 `json:"success_rate"`
	AvgDurationMs int64   `json:"avg_duration_ms"`
	P95DurationMs int64   `json:"p95_duration_ms"`
}

// ServiceQualitySummary is the top-level response: overall metrics plus
// per-model breakdown and optional per-day trends.
type ServiceQualitySummary struct {
	WindowHours int                         `json:"window_hours"`
	WindowStart int64                       `json:"window_start"`
	WindowEnd   int64                       `json:"window_end"` // Exclusive Unix timestamp.
	Overall     ServiceQualityMetric        `json:"overall"`
	ByModel     []ServiceQualityMetric      `json:"by_model"`
	ByDay       []ServiceQualityDailyMetric `json:"by_day"`
}

// SummarizeServiceQuality aggregates the Log table into per-model
// quality metrics for the given time window. When userID > 0, only
// that user's logs are included; 0 means all (admin view).
// An optional model filter applies to both totals and daily trends.
func SummarizeServiceQuality(userID int64, windowHours int, modelFilter ...string) (*ServiceQualitySummary, error) {
	if windowHours < 1 {
		windowHours = 24
	}
	if windowHours > 720 {
		windowHours = 720 // 30 days max
	}
	now := time.Now().UTC()
	filter := ""
	if len(modelFilter) > 0 {
		filter = modelFilter[0]
	}
	return summarizeServiceQuality(userID, windowHours, now.Add(-time.Duration(windowHours)*time.Hour).Unix(), now.Unix()+1, filter)
}

// SummarizeServiceQualityForMonth uses a UTC calendar month, capped at the
// current second for an incomplete month. Monthly windows may span 31 days.
func SummarizeServiceQualityForMonth(userID int64, month time.Time, modelFilter string) (*ServiceQualitySummary, error) {
	start := time.Date(month.Year(), month.Month(), 1, 0, 0, 0, 0, time.UTC).Unix()
	end := time.Date(month.Year(), month.Month()+1, 1, 0, 0, 0, 0, time.UTC).Unix()
	if now := time.Now().UTC().Unix() + 1; end > now {
		end = now
	}
	return summarizeServiceQuality(userID, int((end-start+3599)/3600), start, end, modelFilter)
}

func summarizeServiceQuality(userID int64, windowHours int, start, end int64, modelFilter string) (*ServiceQualitySummary, error) {
	baseWhere := "created_at >= ? AND created_at < ? AND (request_observed = FALSE OR upstream_attempts > 0)"
	args := []any{start, end}
	if userID > 0 {
		baseWhere += " AND user_id = ?"
		args = append(args, userID)
	}
	if modelFilter != "" {
		baseWhere += " AND model = ?"
		args = append(args, modelFilter)
	}

	// Aggregate per model.
	type row struct {
		Model       string
		Total       int64
		Success     int64
		Failed      int64
		AvgDuration float64
		TotalQuota  int64
	}
	var rows []row
	err := DB.Model(&Log{}).
		Select("model AS model, COUNT(*) AS total, "+
			"SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS success, "+
			"SUM(CASE WHEN status IN (2, 3) THEN 1 ELSE 0 END) AS failed, "+
			"COALESCE(AVG("+LogResponseDurationSQL+"), 0) AS avg_duration").
		Where(baseWhere, args...).
		Group("model").
		Order("total DESC").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	percentiles, err := serviceQualityP95(baseWhere, args...)
	if err != nil {
		return nil, err
	}

	amounts, err := readGroupedLogMoney(DB.Model(&Log{}).Where(baseWhere, args...), "model")
	if err != nil {
		return nil, err
	}
	overallMoney := new(big.Int)
	byModel := make([]ServiceQualityMetric, 0, len(rows))
	var overallTotal, overallSuccess, overallFailed int64
	var overallDurationSum float64
	for _, r := range rows {
		successRate := 0.0
		if r.Total > 0 {
			successRate = float64(r.Success) / float64(r.Total)
		}
		metric := ServiceQualityMetric{
			Model:         r.Model,
			TotalRequests: r.Total,
			SuccessCount:  r.Success,
			FailedCount:   r.Failed,
			SuccessRate:   successRate,
			AvgDurationMs: int64(r.AvgDuration),
			P95DurationMs: percentiles.ByModel[r.Model],
			TotalQuota:    legacyUsageQuota(&usageMoneyAt(amounts, r.Model).Charged), TotalQuotaNano: usageMoneyAt(amounts, r.Model).Charged.String(),
			ErrorRate: 1.0 - successRate,
		}
		byModel = append(byModel, metric)
		overallTotal += r.Total
		overallSuccess += r.Success
		overallFailed += r.Failed
		overallMoney.Add(overallMoney, &usageMoneyAt(amounts, r.Model).Charged)
		overallDurationSum += r.AvgDuration * float64(r.Total)
	}

	overall := ServiceQualityMetric{
		TotalRequests: overallTotal,
		SuccessCount:  overallSuccess,
		FailedCount:   overallFailed,
		TotalQuota:    legacyUsageQuota(overallMoney), TotalQuotaNano: overallMoney.String(),
		P95DurationMs: percentiles.Overall,
	}
	if overallTotal > 0 {
		overall.SuccessRate = float64(overallSuccess) / float64(overallTotal)
		overall.ErrorRate = 1.0 - overall.SuccessRate
		overall.AvgDurationMs = int64(overallDurationSum / float64(overallTotal))
	}

	// Bucket recent Unix timestamps as UTC days and format only grouped rows.
	type dayRow struct {
		DateStr string
		Total   int64
		Success int64
		Failed  int64
		AvgDur  float64
	}
	var dayRows []dayRow
	dayExpr := DateFromUnix("created_at")
	err = DB.Model(&Log{}).
		Select(fmt.Sprintf(
			"%s AS date_str, "+
				"COUNT(*) AS total, "+
				"SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS success, "+
				"SUM(CASE WHEN status IN (2, 3) THEN 1 ELSE 0 END) AS failed, "+
				"COALESCE(AVG("+LogResponseDurationSQL+"), 0) AS avg_dur",
			dayExpr)).
		Where(baseWhere, args...).
		Group(dayExpr).
		Order("date_str ASC").
		Scan(&dayRows).Error
	if err != nil {
		return nil, err
	}
	byDay := make([]ServiceQualityDailyMetric, 0, len(dayRows))
	for _, dr := range dayRows {
		sr := 0.0
		if dr.Total > 0 {
			sr = float64(dr.Success) / float64(dr.Total)
		}
		byDay = append(byDay, ServiceQualityDailyMetric{
			Date:          dr.DateStr,
			TotalRequests: dr.Total,
			SuccessCount:  dr.Success,
			FailedCount:   dr.Failed,
			SuccessRate:   sr,
			AvgDurationMs: int64(dr.AvgDur),
			P95DurationMs: percentiles.ByDay[dr.DateStr],
		})
	}

	return &ServiceQualitySummary{
		WindowHours: windowHours,
		WindowStart: start,
		WindowEnd:   end,
		Overall:     overall,
		ByModel:     byModel,
		ByDay:       byDay,
	}, nil
}

// serviceQualityP95 uses the nearest rank ceil(0.95 * n). Non-positive
// durations have no measured latency and do not participate in the rank.
// Equal latencies are counted once before window evaluation; cumulative
// frequencies preserve the exact rank without expanding every sample again.
func serviceQualityP95(where string, args ...any) (serviceQualityPercentiles, error) {
	var ranks []struct {
		Scope      int
		MetricKey  string
		DurationMs int64
	}
	err := DB.Raw(`WITH samples AS (
		SELECT model, `+LogResponseDurationSQL+` AS duration_ms,
			`+DateFromUnix("created_at")+` AS day
		FROM logs WHERE `+where+` AND `+LogResponseDurationSQL+` > 0
	), expanded AS (
		SELECT 0 AS scope, model AS metric_key, duration_ms FROM samples
		UNION ALL
		SELECT 1 AS scope, '' AS metric_key, duration_ms FROM samples
		UNION ALL
		SELECT 2 AS scope, day AS metric_key, duration_ms FROM samples
	), scopes AS (
		SELECT scope, metric_key, duration_ms, COUNT(*) AS frequency
		FROM expanded GROUP BY scope, metric_key, duration_ms
	), ranked AS (
		SELECT scope, metric_key, duration_ms,
			SUM(frequency) OVER (PARTITION BY scope, metric_key ORDER BY duration_ms
				ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS sample_rank,
			SUM(frequency) OVER (PARTITION BY scope, metric_key ORDER BY duration_ms
				ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS sample_count
		FROM scopes
	)
	SELECT scope, metric_key,
		MIN(duration_ms) AS duration_ms FROM ranked
	WHERE sample_rank * 100 >= sample_count * 95
	GROUP BY scope, metric_key`, args...).Scan(&ranks).Error
	if err != nil {
		return serviceQualityPercentiles{}, err
	}
	result := serviceQualityPercentiles{
		ByModel: make(map[string]int64),
		ByDay:   make(map[string]int64),
	}
	for _, rank := range ranks {
		switch rank.Scope {
		case 0:
			result.ByModel[rank.MetricKey] = rank.DurationMs
		case 1:
			result.Overall = rank.DurationMs
		case 2:
			result.ByDay[rank.MetricKey] = rank.DurationMs
		}
	}
	return result, nil
}

type serviceQualityPercentiles struct {
	ByModel map[string]int64
	ByDay   map[string]int64
	Overall int64
}
