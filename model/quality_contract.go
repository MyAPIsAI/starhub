package model

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"time"
)

var ErrQualityContractConflict = errors.New("contract revision changed or effective scopes overlap")

type QualityContractHead struct {
	GroupID  string `gorm:"primaryKey;size:64" json:"group"`
	Revision int64  `json:"revision"`
}

// Contract versions are immutable. Recorded request time, UTC half-open intervals,
// and final request outcomes define accounting independently of current SLA metadata.
type QualityContract struct {
	ID             int64  `gorm:"primaryKey" json:"id"`
	GroupID        string `gorm:"size:64;uniqueIndex:idx_quality_contract_version,priority:1" json:"group"`
	Version        int64  `gorm:"uniqueIndex:idx_quality_contract_version,priority:2" json:"version"`
	OwnerID        int64  `gorm:"index" json:"owner_id"`
	Model          string `gorm:"size:128" json:"model"`
	RequestMode    string `gorm:"size:16" json:"request_mode"`
	EffectiveFrom  int64  `gorm:"index" json:"effective_from"`
	EffectiveUntil int64  `json:"effective_until"`
	SuccessRatePPM *int64 `json:"success_rate_ppm"`
	P95LatencyMS   *int64 `json:"p95_latency_ms"`
	MinimumSamples int    `json:"minimum_samples"`
	PublishedAt    int64  `json:"published_at"`
}

func PublishQualityContract(ctx context.Context, c QualityContract, expected int64, now time.Time) (*QualityContract, error) {
	target := &ServiceGroupSLATarget{SuccessRatePPM: c.SuccessRatePPM, P95LatencyMS: c.P95LatencyMS}
	if c.GroupID == "" || len(c.GroupID) > 64 || len(c.Model) > 128 || c.OwnerID < 0 || c.OwnerID > maxSLARevision || c.EffectiveUntil > 8640000000000 || (c.RequestMode != "" && c.RequestMode != "stream" && c.RequestMode != "nonstream") || c.EffectiveFrom < now.Unix() || c.EffectiveUntil <= c.EffectiveFrom || c.EffectiveUntil-c.EffectiveFrom > 366*86400 || c.MinimumSamples < 1 || c.MinimumSamples > 100000 || expected < 0 || expected >= maxSLARevision || validateSLATarget(target) != nil {
		return nil, errors.New("invalid contract scope, target or effective interval")
	}
	c.ID = 0
	c.Version = expected + 1
	c.PublishedAt = now.Unix()
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var group ServiceGroupConfig
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("group_id = ? AND enabled = ?", c.GroupID, true).First(&group).Error; err != nil {
			return err
		}
		if c.OwnerID > 0 {
			var count int64
			if err := tx.Model(&User{}).Where("id = ?", c.OwnerID).Count(&count).Error; err != nil {
				return err
			}
			if count != 1 {
				return errors.New("account not found")
			}
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&QualityContractHead{GroupID: c.GroupID}).Error; err != nil {
			return err
		}
		result := tx.Model(&QualityContractHead{}).Where("group_id = ? AND revision = ?", c.GroupID, expected).Update("revision", c.Version)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrQualityContractConflict
		}
		q := tx.Model(&QualityContract{}).Where("group_id = ? AND effective_from < ? AND effective_until > ?", c.GroupID, c.EffectiveUntil, c.EffectiveFrom)
		if c.OwnerID > 0 {
			q = q.Where("owner_id = 0 OR owner_id = ?", c.OwnerID)
		}
		if c.Model != "" {
			q = q.Where("model = '' OR model = ?", c.Model)
		}
		if c.RequestMode != "" {
			q = q.Where("request_mode = '' OR request_mode = ?", c.RequestMode)
		}
		var count int64
		if err := q.Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrQualityContractConflict
		}
		return tx.Create(&c).Error
	})
	return &c, err
}

type QualityContractObservation struct {
	Contract        QualityContract `json:"contract"`
	Requests        int64           `json:"requests"`
	Success         int64           `json:"success"`
	Rejected        int64           `json:"rejected"`
	Historical      int64           `json:"historical"`
	DurationSamples int             `json:"duration_samples"`
	DurationP95MS   *int64          `json:"duration_p95_ms"`
	SuccessState    string          `json:"success_state"`
	DurationState   string          `json:"duration_state"`
}
type QualityContractReport struct {
	Schema string                       `json:"schema"`
	From   int64                        `json:"from"`
	Until  int64                        `json:"until"`
	Rows   []QualityContractObservation `json:"rows"`
}

func ReadQualityContracts(ctx context.Context, owner, from, until int64) (*QualityContractReport, error) {
	if owner <= 0 || from < 0 || until <= from || until-from > 31*86400 {
		return nil, errors.New("invalid contract report window")
	}
	report := &QualityContractReport{Schema: "quality_contracts_v1", From: from, Until: until, Rows: []QualityContractObservation{}}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var contracts []QualityContract
		if err := tx.Where("(owner_id = 0 OR owner_id = ?) AND effective_from < ? AND effective_until > ?", owner, until, from).Order("group_id, version").Limit(1001).Find(&contracts).Error; err != nil {
			return err
		}
		if len(contracts) > 1000 {
			return ErrExportTooLarge
		}
		var logs []Log
		if len(contracts) > 0 {
			if err := tx.Where("user_id = ? AND created_at >= ? AND created_at < ?", owner, from, until).Select("created_at,request_group,model,request_mode,request_observed,upstream_attempts,status," + LogResponseDurationSQL + " AS duration_ms").Limit(MaxExportRows + 1).Find(&logs).Error; err != nil {
				return err
			}
			if len(logs) > MaxExportRows {
				return ErrExportTooLarge
			}
		}
		for _, c := range contracts {
			row := QualityContractObservation{Contract: c, SuccessState: "unconfigured", DurationState: "unconfigured"}
			durations := []int64{}
			for _, l := range logs {
				if l.CreatedAt < c.EffectiveFrom || l.CreatedAt >= c.EffectiveUntil || l.RequestGroup != c.GroupID || (c.Model != "" && l.Model != c.Model) || (c.RequestMode != "" && l.RequestMode != c.RequestMode) {
					continue
				}
				if !l.RequestObserved {
					row.Historical++
					continue
				}
				if l.UpstreamAttempts <= 0 {
					row.Rejected++
					continue
				}
				row.Requests++
				if l.Status == 1 {
					row.Success++
					if l.DurationMs > 0 {
						durations = append(durations, l.DurationMs)
					}
				}
			}
			row.DurationSamples = len(durations)
			row.DurationP95MS = qualityP95(durations)
			if c.SuccessRatePPM != nil {
				row.SuccessState = "insufficient"
				if row.Requests >= int64(c.MinimumSamples) {
					row.SuccessState = "pass"
					if row.Success*1000000 < *c.SuccessRatePPM*row.Requests {
						row.SuccessState = "below"
					}
				}
			}
			if c.P95LatencyMS != nil {
				row.DurationState = "insufficient"
				if row.DurationSamples >= c.MinimumSamples {
					row.DurationState = "pass"
					if *row.DurationP95MS > *c.P95LatencyMS {
						row.DurationState = "below"
					}
				}
			}
			report.Rows = append(report.Rows, row)
		}
		return nil
	})
	return report, err
}
