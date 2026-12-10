package model

import (
	"context"
	"errors"
	"reflect"
	"time"

	"gorm.io/gorm"
)

type ChannelProtocolProbe struct {
	Code       string `json:"code,omitempty"`
	Model      string `json:"model"`
	Protocol   string `json:"protocol"`
	Scope      string `json:"scope,omitempty"`
	OK         bool   `json:"ok"`
	HTTPStatus int    `json:"http_status"`
	ElapsedMS  int64  `json:"elapsed_ms"`
	CheckedAt  int64  `json:"checked_at"`
}

func RecordChannelProtocolProbe(ctx context.Context, tested *Channel, result ChannelProtocolProbe) error {
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&Channel{}).Where("id = ?", tested.ID).UpdateColumn("response_time", gorm.Expr("response_time")).Error; err != nil {
			return err
		}
		var current Channel
		if err := tx.First(&current, tested.ID).Error; err != nil {
			return err
		}
		if ChannelEndpointGeneration(&current) != ChannelEndpointGeneration(tested) || current.Key != tested.Key || current.Models != tested.Models || !reflect.DeepEqual(current.ModelCapabilities, tested.ModelCapabilities) {
			return errors.New("channel changed during probe")
		}
		// A deferred check is not a new wire result. Keep its original timestamp.
		if result.Scope == "protected_skip" {
			return nil
		}
		if current.ProtocolProbes == nil {
			current.ProtocolProbes = map[string]ChannelProtocolProbe{}
		}
		result.CheckedAt = time.Now().Unix()
		current.ProtocolProbes[result.Protocol+"|"+result.Model] = result
		if len(current.ProtocolProbes) > 256 {
			oldest := ""
			at := int64(1<<63 - 1)
			for key, value := range current.ProtocolProbes {
				if value.CheckedAt < at {
					oldest, at = key, value.CheckedAt
				}
			}
			delete(current.ProtocolProbes, oldest)
		}
		return tx.Model(&current).Select("protocol_probes").Updates(&current).Error
	})
}
