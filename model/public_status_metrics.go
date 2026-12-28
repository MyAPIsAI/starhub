package model

import (
	"context"
	"gorm.io/gorm"
	"sort"
	"time"
)

type publicStatusCounts struct {
	Model                                                              string
	Date                                                               string
	Cancelled, RecentCancelled                                         int64
	Total, Success, DurationSum, DurationCount                         int64
	RecentTotal, RecentSuccess, RecentDurationSum, RecentDurationCount int64
	Hour                                                               float64
	ModernDurationCount, RecentModernDurationCount                     int64
}

const publicStatusEffectiveSQL = "(status IN (1, 2))"
const publicStatusSuccessSQL = "(status = 1 OR (status = 2 AND response_completed = TRUE))"

const publicStatusCountSQL = `SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END) AS cancelled, COUNT(CASE WHEN ` + publicStatusEffectiveSQL + ` THEN 1 END) AS total, SUM(CASE WHEN ` + publicStatusSuccessSQL + ` THEN 1 ELSE 0 END) AS success,
	SUM(CASE WHEN ` + publicStatusEffectiveSQL + ` AND ` + LogResponseDurationSQL + ` > 0 THEN ` + LogResponseDurationSQL + ` ELSE 0 END) AS duration_sum,
	SUM(CASE WHEN ` + publicStatusEffectiveSQL + ` AND ` + LogResponseDurationSQL + ` > 0 THEN 1 ELSE 0 END) AS duration_count,
	SUM(CASE WHEN ` + publicStatusEffectiveSQL + ` AND timing_version > 0 AND response_duration_ms > 0 THEN 1 ELSE 0 END) AS modern_duration_count`

func statusMetric(total, success, durationSum, durationCount int64, modern ...int64) PublicStatusMetric {
	metric := PublicStatusMetric{TotalRequests: total, SuccessCount: success, FailedCount: total - success, TimingScope: "unknown"}
	if total > 0 {
		rate := float64(success) / float64(total)
		metric.SuccessRate = &rate
	}
	if durationCount > 0 {
		metric.TimingScope = "legacy"
		if len(modern) > 0 && modern[0] > 0 {
			metric.TimingScope = "mixed"
			if modern[0] == durationCount {
				metric.TimingScope = "request_v1"
			}
		}
		average := durationSum / durationCount
		metric.AvgDurationMS = &average
	}
	return metric
}

func populatePublicStatusMetrics(ctx context.Context, view *PublicStatusOverview, scope []publicStatusScope) error {
	start, err := time.Parse("2006-01-02", view.HistoryStart)
	if err != nil {
		return err
	}
	if len(scope) == 0 {
		return nil
	}
	// Filter channel/model pairs without joining logs, so multi-group grants never multiply samples.
	pairs := map[int64]map[string]bool{}
	for _, row := range scope {
		if pairs[row.ChannelID] == nil {
			pairs[row.ChannelID] = map[string]bool{}
		}
		pairs[row.ChannelID][row.Model] = true
	}
	ids := make([]int64, 0, len(pairs))
	for id := range pairs {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	filter := DB.Where("1 = 0")
	for _, id := range ids {
		names := make([]string, 0, len(pairs[id]))
		for name := range pairs[id] {
			names = append(names, name)
		}
		sort.Strings(names)
		filter = filter.Or("channel_id = ? AND model IN ?", id, names)
	}
	statuses := []int{1, 2}
	if view.Scope != nil {
		statuses = append(statuses, 3)
	}
	base := DB.WithContext(ctx).Model(&Log{}).Where("created_at >= ? AND created_at < ? AND status IN ?", start.Unix(), view.WindowEnd, statuses).Where("request_observed = FALSE OR upstream_attempts > 0").Where("failure_stage <> 'billing' OR response_completed = TRUE").Where(filter)
	if view.Scope != nil {
		// A recreated definition does not inherit observations from an older group with the same key.
		base = base.Where("request_group = ? AND created_at > ?", view.Scope.Group, view.Scope.since)
	}
	base = base.Session(&gorm.Session{})
	var totals []publicStatusCounts
	err = base.Select("model, "+publicStatusCountSQL+`,
		SUM(CASE WHEN created_at >= ? AND status = 3 THEN 1 ELSE 0 END) AS recent_cancelled,
		SUM(CASE WHEN created_at >= ? AND `+publicStatusEffectiveSQL+` THEN 1 ELSE 0 END) AS recent_total,
		SUM(CASE WHEN created_at >= ? AND `+publicStatusSuccessSQL+` THEN 1 ELSE 0 END) AS recent_success,
		SUM(CASE WHEN created_at >= ? AND `+publicStatusEffectiveSQL+` AND `+LogResponseDurationSQL+` > 0 THEN `+LogResponseDurationSQL+` ELSE 0 END) AS recent_duration_sum,
		SUM(CASE WHEN created_at >= ? AND `+publicStatusEffectiveSQL+` AND `+LogResponseDurationSQL+` > 0 THEN 1 ELSE 0 END) AS recent_duration_count,
		SUM(CASE WHEN created_at >= ? AND `+publicStatusEffectiveSQL+` AND timing_version > 0 AND response_duration_ms > 0 THEN 1 ELSE 0 END) AS recent_modern_duration_count`, view.WindowStart, view.WindowStart, view.WindowStart, view.WindowStart, view.WindowStart, view.WindowStart).
		Group("model").Scan(&totals).Error
	if err != nil {
		return err
	}
	var days []publicStatusCounts
	day := DateFromUnix("created_at")
	if err := base.Select("model, " + day + " AS date, " + publicStatusCountSQL).Group("model, " + day).Scan(&days).Error; err != nil {
		return err
	}
	var quarters, hours []publicStatusCounts
	if err := base.Where("created_at >= ?", view.Window15Start).Select("model, " + publicStatusCountSQL).Group("model").Scan(&quarters).Error; err != nil {
		return err
	}
	hourSQL := "FLOOR(created_at / 3600.0) * 3600"
	if err := base.Where("created_at >= ?", view.WindowStart).Select("model, " + hourSQL + " AS hour, " + publicStatusCountSQL).Group("model, " + hourSQL).Scan(&hours).Error; err != nil {
		return err
	}
	type percentile struct {
		Model        string
		P95, Samples int64
	}
	var percentiles []percentile
	samples := base.Where("created_at >= ? AND "+publicStatusSuccessSQL+" AND request_mode = ? AND first_content_ms > 0", view.WindowStart, "stream").Select("model, first_content_ms, ROW_NUMBER() OVER (PARTITION BY model ORDER BY first_content_ms) AS sample_rank, COUNT(*) OVER (PARTITION BY model) AS sample_total")
	if err := DB.WithContext(ctx).Table("(?) AS samples", samples).Select("model, MIN(first_content_ms) AS p95, MAX(sample_total) AS samples").Where("sample_rank * 100 >= sample_total * 95").Group("model").Scan(&percentiles).Error; err != nil {
		return err
	}
	byQuarter := map[string]PublicStatusMetric{}
	byHour := map[string]map[int64]PublicStatusMetric{}
	for _, row := range quarters {
		byQuarter[row.Model] = row.metric()
	}
	for _, row := range hours {
		if byHour[row.Model] == nil {
			byHour[row.Model] = map[int64]PublicStatusMetric{}
		}
		byHour[row.Model][int64(row.Hour)] = row.metric()
	}
	byPercentile := map[string]percentile{}
	for _, row := range percentiles {
		byPercentile[row.Model] = row
	}
	byModel := map[string]publicStatusCounts{}
	byDay := map[string]map[string]PublicStatusMetric{}
	for _, row := range totals {
		byModel[row.Model] = row
	}
	for _, row := range days {
		if byDay[row.Model] == nil {
			byDay[row.Model] = map[string]PublicStatusMetric{}
		}
		byDay[row.Model][row.Date] = row.metric()
	}
	unknown, affected, unavailable := false, false, 0
	for i := range view.Models {
		m := &view.Models[i]
		row := byModel[m.ID]
		m.Recent = statusMetric(row.RecentTotal, row.RecentSuccess, row.RecentDurationSum, row.RecentDurationCount, row.RecentModernDurationCount)
		m.Recent.CancelledCount = row.RecentCancelled
		m.Recent15 = byQuarter[m.ID]
		if p, ok := byPercentile[m.ID]; ok {
			value := p.P95
			m.Recent.FirstContentP95MS = &value
			m.Recent.FirstContentSamples = p.Samples
		}
		m.Hours = []PublicStatusHour{}
		for at := view.WindowStart / 3600 * 3600; at < view.WindowEnd; at += 3600 {
			m.Hours = append(m.Hours, PublicStatusHour{From: max(at, view.WindowStart), Until: min(at+3600, view.WindowEnd), PublicStatusMetric: byHour[m.ID][at]})
		}
		m.History = row.metric()
		for date := start; date.Unix() < view.WindowEnd; date = date.AddDate(0, 0, 1) {
			label := date.Format("2006-01-02")
			m.Days = append(m.Days, PublicStatusDay{Date: label, PublicStatusMetric: byDay[m.ID][label]})
		}
		if view.Scope != nil {
			minimum := view.Scope.MinSamples
			m.Recent = suppressSparseStatusMetric(m.Recent, minimum)
			m.Recent15 = suppressSparseStatusMetric(m.Recent15, minimum)
			m.History = suppressSparseStatusMetric(m.History, minimum)
			for i := range m.Hours {
				m.Hours[i].PublicStatusMetric = suppressSparseStatusMetric(m.Hours[i].PublicStatusMetric, minimum)
			}
			for i := range m.Days {
				m.Days[i].PublicStatusMetric = suppressSparseStatusMetric(m.Days[i].PublicStatusMetric, minimum)
			}
		}
		switch {
		case !m.Available:
			m.State = "unavailable"
			affected = true
			unavailable++
		case m.Recent15.TotalRequests == 0:
			m.State = "unknown"
			unknown = true
		case m.Recent15.FailedCount > 0:
			m.State = "degraded"
			affected = true
		default:
			m.State = "operational"
		}
	}
	switch {
	case unavailable == len(view.Models):
		view.State = "unavailable"
	case affected:
		view.State = "degraded"
	case unknown:
		view.State = "unknown"
	default:
		view.State = "operational"
	}
	return nil
}

func (row publicStatusCounts) metric() PublicStatusMetric {
	metric := statusMetric(row.Total, row.Success, row.DurationSum, row.DurationCount, row.ModernDurationCount)
	metric.CancelledCount = row.Cancelled
	return metric
}
