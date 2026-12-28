package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"
	"starhub/common"
	"starhub/pkg/taskpricing"
	"starhub/relay/channel"
	"starhub/relay/channel/ark"
	"starhub/setting"
)

var ErrVideoPolicyWrite = errors.New("use the model video-pricing endpoint to change an explicit video contract")

// Match the catalog's known-video fallback without overriding an explicit type.
func videoPricingEligible(meta ModelMeta) bool {
	if meta.ModelType != "" {
		return meta.ModelType == "video"
	}
	return slices.Contains(meta.TagList(), "video") || ark.IsVideoModel(meta.Model) || meta.Model == "sora" || strings.HasPrefix(meta.Model, "sora-")
}

type VideoPolicyState struct {
	Model         string              `json:"model"`
	Version       int64               `json:"version"`
	LoadedVersion int64               `json:"loaded_version"`
	Policy        *taskpricing.Policy `json:"policy"`
	Eligible      bool                `json:"eligible"`
	History       []VideoPolicyChange `json:"history"`
}
type VideoPolicyChange struct {
	Version   int64               `json:"version"`
	CreatedAt int64               `json:"created_at"`
	Policy    *taskpricing.Policy `json:"policy"`
}

func videoPoliciesTx(tx *gorm.DB) (map[string]taskpricing.Policy, error) {
	var option Option
	err := tx.First(&option, map[string]any{"key": setting.OptionKeyModelBillingPolicies}).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return map[string]taskpricing.Policy{}, nil
	}
	if err != nil {
		return nil, err
	}
	return taskpricing.Decode(option.Value)
}

func ReadVideoPolicy(ctx context.Context, name string) (*VideoPolicyState, error) {
	state := &VideoPolicyState{Model: name, History: []VideoPolicyChange{}}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var revision OptionRevision
		if err := tx.First(&revision, 1).Error; err != nil {
			return err
		}
		state.Version, state.LoadedVersion = revision.Version, LoadedOptionVersion()
		policies, err := videoPoliciesTx(tx)
		if err != nil {
			return err
		}
		if value, exists := policies[name]; exists {
			state.Policy = &value
		}
		var meta ModelMeta
		if err := tx.First(&meta, "model = ?", name).Error; err != nil {
			return err
		}
		state.Eligible = videoPricingEligible(meta)
		var changes []OptionChange
		if err := tx.Where(productionQuote(tx, "key")+" = ?", setting.OptionKeyModelBillingPolicies).Order("version DESC").Limit(100).Find(&changes).Error; err != nil {
			return err
		}
		for _, change := range changes {
			before, err := taskpricing.Decode(change.OldValue)
			if change.OldValue == "" {
				before, err = map[string]taskpricing.Policy{}, nil
			}
			if err != nil {
				return err
			}
			after, err := taskpricing.Decode(change.NewValue)
			if err != nil {
				return err
			}
			left, oldExists := before[name]
			right, newExists := after[name]
			if oldExists == newExists && reflect.DeepEqual(left, right) {
				continue
			}
			var policy *taskpricing.Policy
			if newExists {
				policy = &right
			}
			state.History = append(state.History, VideoPolicyChange{change.Version, change.CreatedAt, policy})
		}
		return nil
	})
	return state, err
}

func VideoPolicyChannelCompatible(ch *Channel, policy *taskpricing.Policy) bool {
	return videoPolicyChannelCompatibleDB(DB, ch, policy)
}

// Repeated metering failures pause this model on this channel for one hour.
func VideoPolicyChannelReady(ch *Channel, name string, policy *taskpricing.Policy) bool {
	if !VideoPolicyChannelCompatible(ch, policy) {
		return false
	}
	if policy == nil {
		return true
	}
	var failures int64
	err := DB.Model(&Task{}).Where("channel_id = ? AND model = ? AND billing_error IN ? AND update_time >= ?", ch.ID, name, []string{"invalid_video_usage", "video_usage_timeout"}, time.Now().Add(-time.Hour).Unix()).Count(&failures).Error
	return err == nil && failures < 3
}

func videoPolicyChannelCompatibleDB(db *gorm.DB, ch *Channel, policy *taskpricing.Policy) bool {
	if policy == nil {
		return true
	}
	if ch.Type == channel.ChannelTypeOpenAI || ch.Type == channel.ChannelTypeArk {
		return true
	}
	if ch.Type != channel.ChannelTypeTaskPlugin {
		return false
	}
	var stored TaskPlugin
	if db.First(&stored, ch.TaskPluginID).Error != nil {
		return false
	}
	var meta struct {
		BillingSchema int      `json:"billingSchema"`
		BillingFacts  []string `json:"billingFacts"`
	}
	if json.Unmarshal([]byte(stored.MetaJSON), &meta) != nil || meta.BillingSchema < policy.Schema || meta.BillingSchema > taskpricing.Schema {
		return false
	}
	names, err := policy.RequiredFacts()
	if err != nil {
		return false
	}
	for _, name := range names {
		if slices.Contains([]string{"n", "task_status", "output_count", "height", "resolution", "video_input", "input_images"}, name) {
			continue
		}
		if policy.DurationSource == "request" && (name == "seconds" || name == "total_output_seconds") {
			continue
		}
		if !slices.Contains(meta.BillingFacts, name) {
			return false
		}
	}
	return true
}

// SaveVideoPolicy patches one model under the existing configuration writer.
func SaveVideoPolicy(ctx context.Context, name string, policy taskpricing.Policy, expected, actor int64, removeTokenSchedule bool) (int64, error) {
	if expected < 0 || expected >= maxPricingOptionVersion-2 {
		return 0, ErrOptionVersionConflict
	}
	if err := policy.Validate(); err != nil {
		return 0, err
	}
	var err error
	policy, err = policy.Normalized()
	if err != nil {
		return 0, err
	}
	var version int64
	err = DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockOptionRevisionTx(tx); err != nil {
			return err
		}
		var revision OptionRevision
		if err := tx.First(&revision, 1).Error; err != nil {
			return err
		}
		if revision.Version != expected {
			return ErrOptionVersionConflict
		}
		var meta ModelMeta
		if err := tx.First(&meta, "model = ?", name).Error; err != nil {
			return err
		}
		if !videoPricingEligible(meta) {
			return errors.New("mark the standard model as video before publishing video pricing")
		}
		var incompatible int64
		if err := tx.Model(&OptionInstance{}).Where("last_seen >= ? AND billing_schema < ?", time.Now().Add(-15*time.Second).Unix(), policy.Schema).Count(&incompatible).Error; err != nil {
			return err
		}
		if incompatible > 0 {
			return errors.New("older serving instances are still active; deploy compatible instances before publishing")
		}
		var channels []Channel
		if err := tx.Where("status = ?", common.ChannelStatusEnabled).Find(&channels).Error; err != nil {
			return err
		}
		compatible := false
		for i := range channels {
			if slices.Contains(SplitList(channels[i].Models), name) && videoPolicyChannelCompatibleDB(tx, &channels[i], &policy) {
				compatible = true
			}
		}
		if !compatible {
			return errors.New("no enabled channel can provide this video contract's facts")
		}
		var schedule Option
		if err := tx.First(&schedule, map[string]any{"key": setting.OptionKeyModelTimeTokenPrices}).Error; err != nil {
			return err
		}
		var schedules map[string]json.RawMessage
		if err := json.Unmarshal([]byte(schedule.Value), &schedules); err != nil {
			return err
		}
		if _, exists := schedules[name]; exists {
			if !removeTokenSchedule {
				return errors.New("review removal of this model's independent token schedule before publishing the video contract")
			}
			delete(schedules, name)
			raw, _ := json.Marshal(schedules)
			normalized, err := setting.NormalizeOption(schedule.Key, string(raw))
			if err != nil {
				return err
			}
			if _, err := saveNormalizedOptionTx(tx, schedule.Key, normalized, actor, -1); err != nil {
				return err
			}
			revision.Version++
		}
		policies, err := videoPoliciesTx(tx)
		if err != nil {
			return err
		}
		policy.Revision = revision.Version + 1
		policies[name] = policy
		raw, err := json.Marshal(policies)
		if err != nil {
			return err
		}
		normalized, err := setting.NormalizeOption(setting.OptionKeyModelBillingPolicies, string(raw))
		if err != nil {
			return err
		}
		version, err = saveNormalizedOptionTx(tx, setting.OptionKeyModelBillingPolicies, normalized, actor, -1)
		return err
	})
	return version, err
}

// RollbackVideoPolicy preserves every other model's latest contract.
func RollbackVideoPolicy(ctx context.Context, name string, target, expected, actor int64) (int64, error) {
	var change OptionChange
	if err := DB.WithContext(ctx).First(&change, "version = ? AND "+productionQuote(DB, "key")+" = ?", target, setting.OptionKeyModelBillingPolicies).Error; err != nil {
		return 0, err
	}
	policies, err := taskpricing.Decode(change.NewValue)
	if err != nil {
		return 0, err
	}
	policy, exists := policies[name]
	if !exists {
		return 0, errors.New("this revision has no explicit contract for this model")
	}
	return SaveVideoPolicy(ctx, name, policy, expected, actor, false)
}

func guardVideoPricingOptionTx(tx *gorm.DB, key, value string) error {
	if key == setting.OptionKeyModelBillingPolicies {
		return ErrVideoPolicyWrite
	}
	if !slices.Contains([]string{setting.OptionKeyModelRatio, setting.OptionKeyCompletionRatio, setting.OptionKeyModelPrice, setting.OptionKeyModelPriceExpr, setting.OptionKeyModelTimeTokenPrices}, key) {
		return nil
	}
	policies, err := videoPoliciesTx(tx)
	if err != nil {
		return err
	}
	if len(policies) == 0 {
		return nil
	}
	var old Option
	if err := tx.First(&old, map[string]any{"key": key}).Error; err != nil {
		return err
	}
	var before, after map[string]json.RawMessage
	if json.Unmarshal([]byte(old.Value), &before) != nil || json.Unmarshal([]byte(value), &after) != nil {
		return ErrVideoPolicyWrite
	}
	for name := range policies {
		if string(before[name]) != string(after[name]) {
			return fmt.Errorf("%w: %s", ErrVideoPolicyWrite, name)
		}
	}
	return nil
}
