package model

import (
	"context"
	"errors"
	"net/http"
	"reflect"
	"time"

	"gorm.io/gorm"
)

type ChannelProtocolProbe struct {
	KeyIndex   *int   `json:"-"`
	Code       string `json:"code,omitempty"`
	Model      string `json:"model"`
	Protocol   string `json:"protocol"`
	Scope      string `json:"scope,omitempty"`
	OK         bool   `json:"ok"`
	HTTPStatus int    `json:"http_status"`
	ElapsedMS  int64  `json:"elapsed_ms"`
	CheckedAt  int64  `json:"checked_at"`
}

type ResponsesProbeState uint8

const (
	ResponsesUnknown ResponsesProbeState = iota
	ResponsesSupported
	ResponsesUnsupported
)

func (probe ChannelProtocolProbe) ResponsesState() ResponsesProbeState {
	if probe.OK {
		return ResponsesSupported
	}
	switch probe.HTTPStatus {
	case http.StatusNotFound, http.StatusMethodNotAllowed, http.StatusNotImplemented:
		return ResponsesUnsupported
	}
	if probe.Code == "probe_protocol_unsupported" {
		return ResponsesUnsupported
	}
	return ResponsesUnknown
}

func (ch *Channel) ResponsesProbeState(name string, index int) ResponsesProbeState {
	if state, ok := ch.ResponsesProbeStates[name][index]; ok {
		return state
	}
	// Legacy results only identify the tested account on a single-key channel.
	if len(ch.Keys()) == 1 && index == 0 {
		return ch.ProtocolProbes["Responses|"+name].ResponsesState()
	}
	return ResponsesUnknown
}

func RecordChannelProtocolProbe(ctx context.Context, tested *Channel, result ChannelProtocolProbe) error {
	return withCurrentProbeChannel(ctx, tested, func(tx *gorm.DB, current *Channel) error {
		// A deferred check is not a new wire result. Keep its original timestamp.
		if result.Scope == "protected_skip" {
			return nil
		}
		if current.ProtocolProbes == nil {
			current.ProtocolProbes = map[string]ChannelProtocolProbe{}
		}
		keys := current.Keys()
		// Preserve old single-key evidence before newer diagnostics replace or evict it.
		if len(keys) == 1 {
			for _, previous := range current.ProtocolProbes {
				if previous.Protocol == "Responses" && current.ResponsesProbeStates[previous.Model][0] == ResponsesUnknown {
					current.setResponsesProbeState(previous.Model, 0, previous.ResponsesState())
				}
			}
		}
		result.CheckedAt = time.Now().Unix()
		current.ProtocolProbes[result.Protocol+"|"+result.Model] = result
		if result.Protocol == "Responses" {
			index := -1
			if result.KeyIndex != nil {
				index = *result.KeyIndex
			} else if len(keys) == 1 {
				index = 0
			}
			if index >= 0 && index < len(keys) {
				current.setResponsesProbeState(result.Model, index, result.ResponsesState())
			}
		}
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
		return tx.Model(current).Select("protocol_probes", "responses_probe_states").Updates(current).Error
	})
}

// RecordResponsesSuccess confirms a previously unverified credential using a
// completed relay call. A concurrent explicit probe retains its decision.
func RecordResponsesSuccess(ctx context.Context, tested *Channel, name string, index int) error {
	if index < 0 || tested.ResponsesProbeState(name, index) != ResponsesUnknown {
		return nil
	}
	return withCurrentProbeChannel(ctx, tested, func(tx *gorm.DB, current *Channel) error {
		if _, enabled := current.KeyAt(index); !enabled || current.ResponsesProbeState(name, index) != ResponsesUnknown {
			return nil
		}
		current.setResponsesProbeState(name, index, ResponsesSupported)
		return tx.Model(current).Select("responses_probe_states").Updates(current).Error
	})
}

func (ch *Channel) setResponsesProbeState(name string, index int, state ResponsesProbeState) {
	if state == ResponsesUnknown {
		return
	}
	if ch.ResponsesProbeStates == nil {
		ch.ResponsesProbeStates = make(map[string]map[int]ResponsesProbeState)
	}
	if ch.ResponsesProbeStates[name] == nil {
		ch.ResponsesProbeStates[name] = make(map[int]ResponsesProbeState)
	}
	ch.ResponsesProbeStates[name][index] = state
}

func withCurrentProbeChannel(ctx context.Context, tested *Channel, write func(*gorm.DB, *Channel) error) error {
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&Channel{}).Where("id = ?", tested.ID).UpdateColumn("response_time", gorm.Expr("response_time")).Error; err != nil {
			return err
		}
		var current Channel
		if err := tx.First(&current, tested.ID).Error; err != nil {
			return err
		}
		if ChannelEndpointGeneration(&current) != ChannelEndpointGeneration(tested) || current.APIVersion != tested.APIVersion || current.Key != tested.Key || current.Models != tested.Models || !reflect.DeepEqual(current.ModelCapabilities, tested.ModelCapabilities) {
			return errors.New("channel changed during protocol check")
		}
		return write(tx, &current)
	})
}
