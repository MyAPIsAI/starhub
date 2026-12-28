package model

import (
	"errors"
	"fmt"
	"sort"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"starhub/common"
)

var ErrChannelResourceNotFound = errors.New("channel resource not found")
var ErrChannelResourceUnavailable = errors.New("channel is closed or its publication is inactive")

// ChannelResourceDisable is an operational gate, separate from publication grants.
type ChannelResourceDisable struct {
	ChannelID int64  `gorm:"primaryKey;autoIncrement:false"`
	Model     string `gorm:"primaryKey;size:128"`
}

type ChannelResource struct {
	Model            string              `json:"model"`
	Enabled          bool                `json:"enabled"`
	UpstreamModels   []string            `json:"upstream_models"`
	Groups           []string            `json:"groups"`
	ProtocolsByGroup map[string][]string `json:"-"`
}

type ChannelResourceState struct {
	State     string            `json:"state"`
	Total     int               `json:"total"`
	Enabled   int               `json:"enabled"`
	Resources []ChannelResource `json:"resources"`
}

// ReadChannelResourceStates batches model resources without multiplying keys or groups.
func ReadChannelResourceStates(channels []Channel) (map[int64]ChannelResourceState, error) {
	var states map[int64]ChannelResourceState
	err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		states, err = readChannelResourceStates(tx, channels)
		return err
	})
	return states, err
}

func readChannelResourceStates(tx *gorm.DB, channels []Channel) (map[int64]ChannelResourceState, error) {
	states := make(map[int64]ChannelResourceState, len(channels))
	if len(channels) == 0 {
		return states, nil
	}
	ids := make([]int64, 0, len(channels))
	for _, ch := range channels {
		ids = append(ids, ch.ID)
	}
	var owners []ResourceGatewayManagedChannel
	var routes []ResourceGatewayRoute
	var localRows []LocalResourceInstance
	var localIDs []int64
	for _, ch := range channels {
		if ch.LocalResources {
			localIDs = append(localIDs, ch.ID)
		}
	}
	if len(localIDs) > 0 {
		if err := tx.Where("channel_id IN ? AND retired_at = 0", localIDs).Find(&localRows).Error; err != nil {
			return nil, err
		}
	}
	local := map[ChannelResourceDisable][]LocalResourceInstance{}
	for _, row := range localRows {
		key := ChannelResourceDisable{ChannelID: row.ChannelID, Model: row.Model}
		local[key] = append(local[key], row)
	}
	var disabled []ChannelResourceDisable
	if err := tx.Where("channel_id IN ?", ids).Find(&owners).Error; err != nil {
		return nil, err
	}
	if err := tx.Where("channel_id IN ?", ids).Find(&routes).Error; err != nil {
		return nil, err
	}
	if err := tx.Where("channel_id IN ?", ids).Find(&disabled).Error; err != nil {
		return nil, err
	}
	managed := map[int64]ResourceGatewayManagedChannel{}
	names := map[int64][]string{}
	details := map[ChannelResourceDisable][]ResourceGatewayRoute{}
	off := map[ChannelResourceDisable]bool{}
	for _, row := range owners {
		managed[row.ChannelID] = row
	}
	for _, row := range routes {
		names[row.ChannelID] = append(names[row.ChannelID], row.Model)
		key := ChannelResourceDisable{ChannelID: row.ChannelID, Model: row.Model}
		details[key] = append(details[key], row)
	}
	for _, row := range disabled {
		off[row] = true
	}
	for _, ch := range channels {
		models := uniqueModelNames(SplitList(ch.Models))
		available := ch.Status == common.ChannelStatusEnabled
		if owner, ok := managed[ch.ID]; ok {
			models = uniqueModelNames(names[ch.ID])
			available = available && owner.Active && validResourceProfile(owner.Profile) && resourceNativeProtocol(ch.Type) != ""
		}
		sort.Strings(models)
		state := ChannelResourceState{State: "closed", Total: len(models), Resources: make([]ChannelResource, 0, len(models))}
		for _, name := range models {
			key := ChannelResourceDisable{ChannelID: ch.ID, Model: name}
			enabled := available && !off[key]
			resource := ChannelResource{Model: name, Enabled: enabled, UpstreamModels: []string{name}, Groups: uniqueModelNames(SplitList(ch.Group))}
			if _, ok := managed[ch.ID]; ok {
				resource.UpstreamModels = []string{}
				resource.Groups = []string{}
				for _, route := range details[key] {
					upstream := route.UpstreamModel
					if upstream == "" {
						upstream = route.Model
					}
					resource.UpstreamModels = append(resource.UpstreamModels, upstream)
					resource.Groups = append(resource.Groups, route.Group)
				}
				resource.UpstreamModels = uniqueModelNames(resource.UpstreamModels)
				resource.Groups = uniqueModelNames(resource.Groups)
			}
			if ch.LocalResources && managed[ch.ID].ChannelID == 0 {
				resource.UpstreamModels, resource.Groups = []string{}, []string{}
				resource.Enabled = false
				resource.ProtocolsByGroup = map[string][]string{}
				for _, row := range local[key] {
					resource.UpstreamModels = append(resource.UpstreamModels, row.UpstreamModel)
					groups := row.effectiveGroups(&ch)
					resource.Groups = append(resource.Groups, groups...)
					for _, group := range groups {
						if !available || !row.allows(&ch, group, row.Protocol) {
							continue
						}
						resource.Enabled = true
						for _, protocol := range ChannelRequestProtocols {
							if ch.AllowsRequestProtocol(protocol) && row.allows(&ch, group, protocol) {
								resource.ProtocolsByGroup[group] = append(resource.ProtocolsByGroup[group], protocol)
							}
						}
					}
				}
				resource.UpstreamModels = uniqueModelNames(resource.UpstreamModels)
				resource.Groups = uniqueModelNames(resource.Groups)
				enabled = resource.Enabled
			}
			sort.Strings(resource.UpstreamModels)
			sort.Strings(resource.Groups)
			state.Resources = append(state.Resources, resource)
			if enabled {
				state.Enabled++
			}
		}
		if state.Enabled > 0 {
			state.State = "partial"
			if state.Enabled == state.Total {
				state.State = "enabled"
			}
		}
		states[ch.ID] = state
	}
	return states, nil
}

func SetChannelResourceEnabled(id int64, name string, enabled bool) (*Channel, error) {
	var ch Channel
	err := mutateChannelConfiguration(func(tx *gorm.DB) error {
		if err := tx.First(&ch, "id = ?", id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrChannelNotFound
			}
			return err
		}
		if ch.LocalResources {
			return ErrChannelResourceUnavailable
		}
		states, err := readChannelResourceStates(tx, []Channel{ch})
		if err != nil {
			return err
		}
		found := false
		for _, resource := range states[id].Resources {
			found = found || resource.Model == name
		}
		if !found {
			return ErrChannelResourceNotFound
		}
		if enabled {
			if ch.Status != common.ChannelStatusEnabled {
				return ErrChannelResourceUnavailable
			}
			var owner ResourceGatewayManagedChannel
			err := tx.First(&owner, "channel_id = ?", id).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			if err == nil && (!owner.Active || !validResourceProfile(owner.Profile)) {
				return ErrChannelResourceUnavailable
			}
			if err := validateTaskPluginChannel(tx, &ch); err != nil {
				return fmt.Errorf("%w: %v", ErrTaskPluginConfiguration, err)
			}
			if err := tx.Where("channel_id = ? AND model = ?", id, name).Delete(&ChannelResourceDisable{}).Error; err != nil {
				return err
			}
		} else {
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ChannelResourceDisable{ChannelID: id, Model: name}).Error; err != nil {
				return err
			}
		}
		return rebuildAbilities(tx, &ch)
	})
	if err != nil {
		return nil, err
	}
	return &ch, nil
}

func applyChannelResourceDisables(tx *gorm.DB, id int64) error {
	return tx.Model(&Ability{}).Where("channel_id = ? AND model IN (?)", id,
		tx.Model(&ChannelResourceDisable{}).Select("model").Where("channel_id = ?", id)).Update("enabled", false).Error
}
