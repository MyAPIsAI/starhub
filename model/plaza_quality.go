package model

import (
	"context"
	"time"
)

type PlazaQualityMetric struct {
	TotalRequests int64    `json:"total_requests"`
	SuccessCount  int64    `json:"success_count"`
	FailedCount   int64    `json:"failed_count"`
	SuccessRate   *float64 `json:"success_rate"`
}

type PlazaQualityHour struct {
	From      int64 `json:"from"`
	Until     int64 `json:"until"`
	Completed bool  `json:"completed"`
	PlazaQualityMetric
}

type PlazaQualityDay struct {
	Version     bool               `json:"quality_hours_v1"`
	Model       string             `json:"model"`
	Group       string             `json:"group"`
	Date        string             `json:"date"`
	Timezone    string             `json:"timezone"`
	FirstDate   string             `json:"first_date"`
	LastDate    string             `json:"last_date"`
	GeneratedAt int64              `json:"generated_at"`
	Hours       []PlazaQualityHour `json:"hours"`
	Overall     PlazaQualityMetric `json:"overall"`
}

func plazaQualityMetric(total, success int64) PlazaQualityMetric {
	m := PlazaQualityMetric{TotalRequests: total, SuccessCount: success, FailedCount: total - success}
	if total > 0 {
		rate := float64(success) / float64(total)
		m.SuccessRate = &rate
	}
	return m
}

// ReadPlazaQualityDay requires the caller to check catalog visibility and group
// access. Only logs with an explicit historical group and a current resource
// grant are attributable; legacy rows without that evidence stay excluded.
func ReadPlazaQualityDay(ctx context.Context, name, group string, day, now time.Time) (*PlazaQualityDay, error) {
	now = now.UTC()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	start, end := day.Unix(), day.AddDate(0, 0, 1).Unix()
	cutoff := min(end, now.Unix()/3600*3600)
	view := &PlazaQualityDay{Version: true, Model: name, Group: group, Date: day.Format("2006-01-02"), Timezone: "UTC", FirstDate: today.AddDate(0, 0, -89).Format("2006-01-02"), LastDate: today.Format("2006-01-02"), GeneratedAt: now.Unix(), Hours: []PlazaQualityHour{}}
	type bucket struct {
		Hour           float64
		Total, Success int64
	}
	var counts []bucket
	grants := DB.Table("abilities AS a").Select("a.channel_id").Joins("JOIN channels c ON c.id = a.channel_id").Where("a.model = ?", name).Where(map[string]any{"a.group": group}).Where(resourceGatewayGrantCondition("a"))
	hourSQL := "FLOOR(created_at / 3600.0) * 3600"
	err := DB.WithContext(ctx).Model(&Log{}).
		Where("model = ? AND request_group = ? AND created_at >= ? AND created_at < ?", name, group, start, cutoff).
		Where("channel_id IN (?)", grants).Where("status IN ?", []int{1, 2}).
		Where("request_observed = FALSE OR upstream_attempts > 0").
		Where("failure_stage <> 'billing' OR response_completed = TRUE").
		Select(hourSQL + " AS hour, COUNT(*) AS total, SUM(CASE WHEN " + publicStatusSuccessSQL + " THEN 1 ELSE 0 END) AS success").Group(hourSQL).Scan(&counts).Error
	if err != nil {
		return nil, err
	}
	byHour := map[int64]bucket{}
	for _, row := range counts {
		byHour[int64(row.Hour)] = row
	}
	var total, success int64
	for at := start; at < end; at += 3600 {
		row := byHour[at]
		view.Hours = append(view.Hours, PlazaQualityHour{From: at, Until: at + 3600, Completed: at+3600 <= now.Unix(), PlazaQualityMetric: plazaQualityMetric(row.Total, row.Success)})
		total += row.Total
		success += row.Success
	}
	view.Overall = plazaQualityMetric(total, success)
	return view, nil
}
