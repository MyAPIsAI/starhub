package model

import (
	"context"
	"errors"
	"sort"

	"gorm.io/gorm"
)

type QualityBucket struct {
	Name    string `json:"name"`
	Samples int    `json:"samples"`
	P95MS   *int64 `json:"p95_ms"`
	values  []int64
}
type QualityReportRow struct {
	Group           string           `json:"group"`
	Model           string           `json:"model"`
	Requests        int64            `json:"requests"`
	Success         int64            `json:"success"`
	Cancelled       int64            `json:"cancelled"`
	RetrySuccess    int64            `json:"retry_success"`
	Historical      int64            `json:"historical"`
	Rejected        int64            `json:"rejected"`
	DurationSamples int              `json:"duration_samples"`
	DurationP95MS   *int64           `json:"duration_p95_ms"`
	Buckets         []QualityBucket  `json:"buckets"`
	Target          *ServiceGroupSLA `json:"target"`
	SuccessState    string           `json:"success_state"`
	DurationState   string           `json:"duration_state"`
	durations       []int64
}
type QualityReport struct {
	From           int64               `json:"from"`
	Until          int64               `json:"until"`
	MinimumSamples int                 `json:"minimum_samples"`
	Rows           []*QualityReportRow `json:"rows"`
}

func qualityP95(values []int64) *int64 {
	if len(values) == 0 {
		return nil
	}
	sort.Slice(values, func(i, j int) bool { return values[i] < values[j] })
	value := values[(len(values)*95+99)/100-1]
	return &value
}

// ReadQualityReport uses observed upstream attempts and captured historical dimensions.
// Successful streaming content samples are separate from total response duration.
func ReadQualityReport(ctx context.Context, filters LogFilters) (*QualityReport, error) {
	if filters.UserID <= 0 || filters.From < 0 || filters.Until <= filters.From || filters.Until-filters.From > 31*86400 {
		return nil, errors.New("invalid quality scope")
	}
	result := &QualityReport{From: filters.From, Until: filters.Until, MinimumSamples: 20, Rows: []*QualityReportRow{}}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var logs []Log
		if err := filteredLogQuery(tx, filters).Select("request_group, model, request_observed, upstream_attempts, status, " + LogResponseDurationSQL + " AS duration_ms, request_mode, first_content_ms, prompt_tokens, usage_source").Limit(MaxExportRows + 1).Find(&logs).Error; err != nil {
			return err
		}
		if len(logs) > MaxExportRows {
			return ErrExportTooLarge
		}
		groups := map[[2]string]*QualityReportRow{}
		for _, log := range logs {
			key := [2]string{log.RequestGroup, log.Model}
			row := groups[key]
			if row == nil {
				row = &QualityReportRow{Group: key[0], Model: key[1], SuccessState: "unconfigured", DurationState: "unconfigured", Buckets: []QualityBucket{{Name: "0-1024"}, {Name: "1025-8192"}, {Name: "8193-32768"}, {Name: "32769+"}, {Name: "unknown"}}}
				groups[key] = row
				result.Rows = append(result.Rows, row)
			}
			if !log.RequestObserved {
				row.Historical++
				continue
			}
			if log.UpstreamAttempts <= 0 {
				row.Rejected++
				continue
			}
			row.Requests++
			if log.Status == 3 {
				row.Cancelled++
			}
			if log.Status != 1 {
				continue
			}
			row.Success++
			if log.UpstreamAttempts > 1 {
				row.RetrySuccess++
			}
			if log.DurationMs > 0 {
				row.durations = append(row.durations, log.DurationMs)
			}
			if log.RequestMode != "stream" || log.FirstContentMS == nil || *log.FirstContentMS <= 0 {
				continue
			}
			bucket := 0
			switch {
			case log.UsageSource == "" || log.UsageSource == "unknown" || log.PromptTokens < 0:
				bucket = 4
			case log.PromptTokens > 32768:
				bucket = 3
			case log.PromptTokens > 8192:
				bucket = 2
			case log.PromptTokens > 1024:
				bucket = 1
			}
			row.Buckets[bucket].values = append(row.Buckets[bucket].values, *log.FirstContentMS)
		}
		var configs []ServiceGroupConfig
		if err := tx.Where("enabled = ?", true).Find(&configs).Error; err != nil {
			return err
		}
		targets := map[string]ServiceGroupSLA{}
		for _, config := range configs {
			sla := config.ServiceLevel()
			if sla.Targets != nil && sla.Revision > 0 && sla.Revision <= maxSLARevision && sla.UpdatedAt > 0 && validateSLATarget(sla.Targets) == nil {
				targets[config.GroupID] = sla
			}
		}
		for _, row := range result.Rows {
			row.DurationSamples = len(row.durations)
			row.DurationP95MS = qualityP95(row.durations)
			for i := range row.Buckets {
				row.Buckets[i].Samples = len(row.Buckets[i].values)
				row.Buckets[i].P95MS = qualityP95(row.Buckets[i].values)
			}
			if sla, ok := targets[row.Group]; ok && row.Group != "" {
				row.Target = &sla
				if target := sla.Targets.SuccessRatePPM; target != nil {
					row.SuccessState = "insufficient"
					if row.Requests >= 20 {
						row.SuccessState = "pass"
						if row.Success*1000000 < *target*row.Requests {
							row.SuccessState = "below"
						}
					}
				}
				if target := sla.Targets.P95LatencyMS; target != nil {
					row.DurationState = "insufficient"
					if row.DurationSamples >= 20 {
						row.DurationState = "pass"
						if *row.DurationP95MS > *target {
							row.DurationState = "below"
						}
					}
				}
			}
		}
		sort.Slice(result.Rows, func(i, j int) bool {
			a, b := result.Rows[i], result.Rows[j]
			if a.Group == b.Group {
				return a.Model < b.Model
			}
			return a.Group < b.Group
		})
		return nil
	})
	return result, err
}
