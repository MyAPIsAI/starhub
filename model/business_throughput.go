package model

import (
	"context"
	"time"

	"gorm.io/gorm"
)

// BusinessThroughput counts completed request logs, never upstream attempts.
type BusinessThroughput struct {
	RealtimeRPM   int64  `json:"realtime_rpm"`
	RealtimeTPM   int64  `json:"realtime_tpm"`
	PeakRPM       int64  `json:"peak_rpm"`
	PeakTPM       int64  `json:"peak_tpm"`
	PeakRPMAt     *int64 `json:"peak_rpm_at"`
	PeakTPMAt     *int64 `json:"peak_tpm_at"`
	WindowSeconds int64  `json:"window_seconds"`
	AsOf          int64  `json:"as_of"`
}

func ReadBusinessThroughput(ctx context.Context, from, until int64, now time.Time) (*BusinessThroughput, error) {
	stamp := now.Unix()
	result := &BusinessThroughput{WindowSeconds: 60, AsOf: stamp}
	minute := "CAST(created_at / 60 AS INTEGER)"
	if CurrentDialect() == "mysql" {
		minute = "FLOOR(created_at / 60)"
	}
	tokens := "COALESCE(SUM(CASE WHEN prompt_tokens > 0 THEN prompt_tokens ELSE 0 END), 0) + COALESCE(SUM(CASE WHEN completion_tokens > 0 THEN completion_tokens ELSE 0 END), 0)"
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var live struct {
			RPM int64
			TPM int64
		}
		if err := tx.Model(&Log{}).Select("COUNT(*) AS rpm, "+tokens+" AS tpm").Where("user_id > 0 AND created_at >= ? AND created_at < ?", stamp-60, stamp).Scan(&live).Error; err != nil {
			return err
		}
		result.RealtimeRPM, result.RealtimeTPM = live.RPM, live.TPM
		rows, err := tx.Model(&Log{}).Select(minute+" AS minute, COUNT(*) AS rpm, "+tokens+" AS tpm").Where("user_id > 0 AND created_at >= ? AND created_at < ?", from, min(until, stamp)).Group(minute).Order("minute").Rows()
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var bucket, rpm, tpm int64
			if err := rows.Scan(&bucket, &rpm, &tpm); err != nil {
				return err
			}
			at := bucket * 60
			if rpm > result.PeakRPM {
				result.PeakRPM, result.PeakRPMAt = rpm, &at
			}
			if tpm > result.PeakTPM {
				result.PeakTPM, result.PeakTPMAt = tpm, &at
			}
		}
		return rows.Err()
	})
	return result, err
}
