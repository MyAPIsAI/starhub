package model

import (
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"time"

	"gorm.io/gorm"
	"starhub/common"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

// Keep the persisted platform identifier shared by all admin video probes.
const ArkVideoProbePlatform = "ark-video-probe"

// ReserveVideoProbe persists admission before HTTP and serializes duplicate submissions.
func ReserveVideoProbe(task *Task, expected *Channel) (*Task, bool, error) {
	duplicate := errors.New("duplicate video probe")
	var prior Task
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(task).Error; err != nil {
			return err
		}
		err := tx.Where("platform = ? AND channel_id = ? AND user_id = ? AND quota_reservation_id = ? AND id <> ?", ArkVideoProbePlatform, task.ChannelID, task.UserID, task.QuotaReservationID, task.ID).First(&prior).Error
		if err == nil {
			if !sameVideoProbeRequest(&prior, task) || (prior.Protocol != "" && prior.Protocol != task.Protocol) {
				return errors.New("video_probe_request_conflict")
			}
			return duplicate
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var current Channel
		if err := tx.First(&current, "id = ?", expected.ID).Error; err != nil {
			return err
		}
		_, enabled := current.KeyAt(task.KeyIndex)
		if !reflect.DeepEqual(current.ModelCapabilities, expected.ModelCapabilities) {
			return errors.New("video_probe_channel_changed")
		}
		if err := prepareResourceEntryProbeTx(tx, &current, task.Model); err != nil || current.RuntimeProbeContext != expected.RuntimeProbeContext {
			return errors.New("video_probe_channel_changed")
		}
		if (current.Type != channel.ChannelTypeArk && current.Type != channel.ChannelTypeOpenAI) || current.Type != expected.Type || current.Status != common.ChannelStatusEnabled || current.Key != expected.Key || current.BaseURL != expected.BaseURL || !enabled || !slices.Contains(SplitList(current.Models), task.Model) {
			return errors.New("video_probe_channel_changed")
		}
		var active int64
		if err := tx.Model(&Task{}).Where("platform = ? AND channel_id = ? AND id <> ? AND status NOT IN ?", ArkVideoProbePlatform, current.ID, task.ID, []string{"succeeded", "failed", "cancelled"}).Count(&active).Error; err != nil {
			return err
		}
		if active > 0 {
			return errors.New("video_probe_already_running")
		}
		return nil
	})
	if errors.Is(err, duplicate) {
		return &prior, false, nil
	}
	return task, err == nil, err
}

func sameVideoProbeRequest(a, b *Task) bool {
	if a.RequestMeta == b.RequestMeta {
		return true
	}
	var old, current struct {
		dto.TaskRequest
		Probe *struct {
			UpstreamModel string `json:"upstream_model"`
			Context       string `json:"context"`
		} `json:"_probe"`
	}
	if json.Unmarshal([]byte(a.RequestMeta), &old) != nil || json.Unmarshal([]byte(b.RequestMeta), &current) != nil {
		return false
	}
	return old.Probe == nil && current.Probe != nil && current.Probe.Context == "" && current.Probe.UpstreamModel == b.Model && reflect.DeepEqual(old.TaskRequest, current.TaskRequest)
}

type VideoProbePollState struct {
	Failures int   `json:"failures"`
	RetryAt  int64 `json:"retry_at"`
	Paused   bool  `json:"paused"`
}

func VideoProbePollingState(task *Task) VideoProbePollState {
	var envelope struct {
		Poll VideoProbePollState `json:"probe_poll"`
	}
	_ = json.Unmarshal([]byte(task.ResultMeta), &envelope)
	return envelope.Poll
}

// Query failures never claim that a paid generation failed or submit it again.
func RecordVideoProbePollError(id int64, code string) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var task Task
		if err := tx.First(&task, id).Error; err != nil {
			return err
		}
		if task.Platform != ArkVideoProbePlatform || dto.IsTerminalTaskStatus(task.Status) {
			return nil
		}
		state := VideoProbePollingState(&task)
		state.Failures = min(state.Failures+1, 5)
		state.Paused = state.Failures >= 5
		state.RetryAt = time.Now().Unix() + int64(min(4<<state.Failures, 60))
		meta, _ := json.Marshal(map[string]any{"probe_poll": state})
		return tx.Model(&Task{}).Where("id = ? AND status NOT IN ?", id, []string{"succeeded", "failed", "cancelled"}).Updates(map[string]any{"fail_reason": code, "result_meta": string(meta)}).Error
	})
}

// UpdateVideoProbe never settles customer quota; only the upstream charges for this admin test.
func UpdateVideoProbe(id int64, status, reason, result string) error {
	values := map[string]any{"status": status, "fail_reason": reason, "result_meta": result, "update_time": time.Now().Unix()}
	if status == "succeeded" || status == "failed" || status == "cancelled" {
		values["complete_time"] = time.Now().Unix()
	}
	return DB.Model(&Task{}).Where("id = ? AND platform = ? AND status NOT IN ?", id, ArkVideoProbePlatform, []string{"succeeded", "failed", "cancelled"}).Updates(values).Error
}
