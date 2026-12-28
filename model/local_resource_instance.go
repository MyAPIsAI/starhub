package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"

	"starhub/common"
	"starhub/relay/channel"
	"starhub/setting"
)

var (
	ErrLocalResourceConflict    = errors.New("channel resource changed; refresh before saving")
	ErrLocalResourceUnavailable = errors.New("channel resources are managed by another routing authority")
	ErrInvalidLocalResource     = errors.New("invalid local resource instance")
)

const maxLocalChannelResources = 512

// LocalResourceInstance is the durable local inventory. Abilities are its routing projection.
// Rows are retained after deletion so execution and audit records keep their stable identity.
type LocalResourceInstance struct {
	ID            int64    `gorm:"primaryKey;autoIncrement" json:"id,string"`
	ChannelID     int64    `gorm:"index:idx_local_resource_channel;not null" json:"-"`
	Model         string   `gorm:"size:128;not null" json:"model"`
	UpstreamModel string   `gorm:"size:128;not null" json:"upstream_model"`
	Protocol      string   `gorm:"size:16;not null" json:"protocol"`
	Groups        []string `gorm:"serializer:json;type:text" json:"groups"`
	Priority      *int64   `json:"priority"`
	Weight        *int64   `json:"weight"`
	Enabled       bool     `gorm:"not null" json:"enabled"`
	Revision      int64    `gorm:"not null" json:"revision,string"`
	RetiredAt     int64    `gorm:"index:idx_local_resource_channel;not null;default:0" json:"-"`
}

type PublishedChannelInstance struct {
	ID            string   `json:"id"`
	Model         string   `json:"model"`
	UpstreamModel string   `json:"upstream_model"`
	Groups        []string `json:"groups"`
}

type LocalResourceCatalog struct {
	Published             []PublishedChannelInstance `json:"published,omitempty"`
	Mode                  string                     `json:"mode"`
	ConfigurationRevision int64                      `json:"configuration_revision,string"`
	Groups                []string                   `json:"channel_groups"`
	Items                 []LocalResourceInstance    `json:"items"`
}

func localResourceCatalog(tx *gorm.DB, ch *Channel) (LocalResourceCatalog, error) {
	result := LocalResourceCatalog{Mode: "legacy", Groups: ChannelGroups(ch), Items: []LocalResourceInstance{}}
	var state ChannelConfigurationState
	if err := tx.First(&state, 1).Error; err != nil {
		return result, err
	}
	result.ConfigurationRevision = state.Revision
	var owners int64
	if err := tx.Model(&ResourceGatewayManagedChannel{}).Where("channel_id = ?", ch.ID).Count(&owners).Error; err != nil {
		return result, err
	}
	if owners > 0 {
		result.Mode = "published"
		var routes []ResourceGatewayRoute
		if err := tx.Where("channel_id = ?", ch.ID).Find(&routes).Error; err != nil {
			return result, err
		}
		type identity struct{ id, model, upstream string }
		published := map[identity][]string{}
		for _, route := range routes {
			if route.Sources == "" {
				continue
			}
			var sources []ResourcePublicationSource
			if err := json.Unmarshal([]byte(route.Sources), &sources); err != nil {
				return result, err
			}
			for _, source := range sources {
				if source.ResourceID == "" {
					continue
				}
				upstream := route.UpstreamModel
				if upstream == "" {
					upstream = route.Model
				}
				key := identity{source.ResourceID, route.Model, upstream}
				published[key] = append(published[key], route.Group)
			}
		}
		for key, groups := range published {
			groups = uniqueModelNames(groups)
			slices.Sort(groups)
			result.Published = append(result.Published, PublishedChannelInstance{ID: key.id, Model: key.model, UpstreamModel: key.upstream, Groups: groups})
		}
		sort.Slice(result.Published, func(i, j int) bool {
			a, b := result.Published[i], result.Published[j]
			if a.ID != b.ID {
				return a.ID < b.ID
			}
			if a.Model != b.Model {
				return a.Model < b.Model
			}
			return a.UpstreamModel < b.UpstreamModel
		})
		return result, nil
	}
	if ch.LocalResources {
		result.Mode = "local"
		if err := tx.Where("channel_id = ? AND retired_at = 0", ch.ID).Order("id").Find(&result.Items).Error; err != nil {
			return result, err
		}
	}
	if !supportsLocalResources(ch) {
		result.Mode = "unsupported"
	}
	return result, nil
}

func ReadLocalResourceCatalog(ctx context.Context, channelID int64) (LocalResourceCatalog, error) {
	var result LocalResourceCatalog
	err := readSnapshot(DB.WithContext(ctx), func(tx *gorm.DB) error {
		var ch Channel
		if err := tx.First(&ch, channelID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrChannelNotFound
			}
			return err
		}
		var err error
		result, err = localResourceCatalog(tx, &ch)
		return err
	})
	return result, err
}

func supportsLocalResources(ch *Channel) bool {
	if setting.IsCommercialMode() || ch.TaskPluginID != 0 || ch.Weight > 1_000_000 {
		return false
	}
	switch ch.Type {
	case channel.ChannelTypeOpenAI, channel.ChannelTypeAzure, channel.ChannelTypeClaude, channel.ChannelTypeGemini:
		return true
	}
	return false
}

// Inherit a nil list. An explicit list must stay within the channel's allowed groups.
func (row LocalResourceInstance) effectiveGroups(ch *Channel) []string {
	inherited := ChannelGroups(ch)
	if row.Groups == nil {
		return inherited
	}
	groups := make([]string, 0, len(row.Groups))
	for _, group := range row.Groups {
		if slices.Contains(inherited, group) {
			groups = append(groups, group)
		}
	}
	return groups
}

func (row LocalResourceInstance) allows(ch *Channel, group, protocol string) bool {
	return row.Enabled && row.RetiredAt == 0 && slices.Contains(row.effectiveGroups(ch), group) &&
		(row.Protocol == "" || protocol == row.Protocol && ch.AllowsRequestProtocol(protocol))
}

func (row LocalResourceInstance) priority(ch *Channel) int64 {
	if row.Priority != nil {
		return *row.Priority
	}
	return ch.Priority
}

func (row LocalResourceInstance) weight(ch *Channel) int64 {
	if row.Weight != nil {
		return effectiveWeight(*row.Weight)
	}
	return effectiveWeight(ch.Weight)
}

var localResourceModelPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$`)

func validateLocalResource(ch *Channel, row *LocalResourceInstance) error {
	row.Model = strings.TrimSpace(row.Model)
	row.UpstreamModel = strings.TrimSpace(row.UpstreamModel)
	if !localResourceModelPattern.MatchString(row.Model) || !concreteResourceModel(row.Model) ||
		!localResourceModelPattern.MatchString(row.UpstreamModel) || !concreteResourceModel(row.UpstreamModel) {
		return fmt.Errorf("%w: model identifiers must be valid adapter model names", ErrInvalidLocalResource)
	}
	if (ch.Type == channel.ChannelTypeGemini || ch.Type == channel.ChannelTypeAzure) && strings.Contains(row.UpstreamModel, ":") {
		return fmt.Errorf("%w: upstream must be a single model path component", ErrInvalidLocalResource)
	}
	if row.Protocol == "" && row.UpstreamModel != row.Model {
		return fmt.Errorf("%w: select a client protocol for an alias", ErrInvalidLocalResource)
	}
	if row.Protocol != "" && (!slices.Contains(ChannelRequestProtocols, row.Protocol) || !ch.AllowsRequestProtocol(row.Protocol) ||
		row.Protocol == "Responses" && ch.Type != channel.ChannelTypeOpenAI && ch.Type != channel.ChannelTypeAzure) {
		return fmt.Errorf("%w: protocol is unavailable on this adapter", ErrInvalidLocalResource)
	}
	if row.Groups != nil {
		row.Groups = uniqueModelNames(row.Groups)
		if len(row.Groups) == 0 || len(row.Groups) != len(row.effectiveGroups(ch)) {
			return fmt.Errorf("%w: choose groups assigned to the channel", ErrInvalidLocalResource)
		}
		slices.Sort(row.Groups)
	}
	if row.Priority != nil && (*row.Priority < 0 || *row.Priority > 1_000_000) || row.Weight != nil && (*row.Weight < 1 || *row.Weight > 1_000_000) {
		return fmt.Errorf("%w: priority or weight is out of range", ErrInvalidLocalResource)
	}
	return nil
}

func activateLocalResources(tx *gorm.DB, ch *Channel) error {
	var disabled []ChannelResourceDisable
	if err := tx.Where("channel_id = ?", ch.ID).Find(&disabled).Error; err != nil {
		return err
	}
	off := map[string]bool{}
	for _, d := range disabled {
		off[d.Model] = true
	}
	models := uniqueModelNames(SplitList(ch.Models))
	if len(models) > maxLocalChannelResources {
		return ErrInvalidLocalResource
	}
	for _, name := range models {
		row := LocalResourceInstance{ChannelID: ch.ID, Model: name, UpstreamModel: name, Enabled: !off[name], Revision: 1}
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
	}
	if err := tx.Where("channel_id = ?", ch.ID).Delete(&ChannelResourceDisable{}).Error; err != nil {
		return err
	}
	ch.LocalResources = true
	return tx.Model(ch).Update("local_resources", true).Error
}

// SaveLocalResource uses the channel revision for the legacy transition and the
// instance revision for every subsequent edit.
func SaveLocalResource(ctx context.Context, channelID int64, expectedConfiguration int64, row LocalResourceInstance, retire, initialize bool) (LocalResourceCatalog, error) {
	var result LocalResourceCatalog
	err := mutateChannelConfigurationContext(ctx, func(tx *gorm.DB) error {
		var ch Channel
		if err := tx.First(&ch, channelID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrChannelNotFound
			}
			return err
		}
		catalog, err := localResourceCatalog(tx, &ch)
		if err != nil {
			return err
		}
		if catalog.Mode == "published" || catalog.Mode == "unsupported" {
			return ErrLocalResourceUnavailable
		}
		if initialize && ch.LocalResources {
			return ErrLocalResourceConflict
		}
		if !ch.LocalResources {
			if expectedConfiguration != catalog.ConfigurationRevision-1 || row.ID != 0 || retire {
				return ErrLocalResourceConflict
			}
			if err := activateLocalResources(tx, &ch); err != nil {
				return err
			}
			catalog, err = localResourceCatalog(tx, &ch)
			if err != nil {
				return err
			}
			if initialize {
				if err := rebuildAbilities(tx, &ch); err != nil {
					return err
				}
				result = catalog
				return nil
			}
		}
		row.ChannelID, row.RetiredAt = ch.ID, 0
		if row.ID != 0 {
			var prior LocalResourceInstance
			if err := tx.First(&prior, "id = ? AND channel_id = ? AND retired_at = 0", row.ID, ch.ID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return ErrLocalResourceConflict
				}
				return err
			}
			if row.Revision != prior.Revision || row.Revision >= maxResourceRevision {
				return ErrLocalResourceConflict
			}
			if retire {
				row = prior
				row.RetiredAt = time.Now().Unix()
				row.Enabled = false
			}
			row.Revision++
		} else if retire || row.Revision != 0 {
			return ErrLocalResourceConflict
		} else {
			if len(catalog.Items) >= maxLocalChannelResources {
				return ErrInvalidLocalResource
			}
			row.Revision = 1
		}
		if !retire {
			if err := validateLocalResource(&ch, &row); err != nil {
				return err
			}
			for _, prior := range catalog.Items {
				if prior.ID != row.ID && prior.Model == row.Model && prior.UpstreamModel == row.UpstreamModel && prior.Protocol == row.Protocol &&
					sameResourceSet(prior.effectiveGroups(&ch), row.effectiveGroups(&ch)) {
					return fmt.Errorf("%w: duplicate model, upstream, protocol and group mapping", ErrInvalidLocalResource)
				}
			}
		}
		if row.ID == 0 {
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
		} else if err := tx.Save(&row).Error; err != nil {
			return err
		}
		result, err = localResourceCatalog(tx, &ch)
		if err != nil {
			return err
		}
		names := make([]string, 0, len(result.Items))
		for _, item := range result.Items {
			names = append(names, item.Model)
		}
		names = uniqueModelNames(names)
		ch.Models = strings.Join(names, ",")
		if err := tx.Model(&ch).Update("models", ch.Models).Error; err != nil {
			return err
		}
		if err := rebuildAbilities(tx, &ch); err != nil {
			return err
		}
		if len(names) > 0 {
			if _, err := ensureChannelModelMetadata(tx, names, true); err != nil {
				return err
			}
		}
		return nil
	})
	return result, err
}

func addLocalResourceAbilities(tx *gorm.DB, ch *Channel) error {
	var instances []LocalResourceInstance
	if err := tx.Where("channel_id = ? AND retired_at = 0", ch.ID).Find(&instances).Error; err != nil {
		return err
	}
	type pair struct{ model, group string }
	abilities := map[pair]Ability{}
	for _, row := range instances {
		for _, group := range row.effectiveGroups(ch) {
			key := pair{row.Model, group}
			ability, present := abilities[key]
			if !present {
				ability = Ability{ChannelID: ch.ID, Model: row.Model, Group: group, Priority: ch.Priority, Weight: ch.Weight}
			}
			if row.allows(ch, group, row.Protocol) && ch.Status == common.ChannelStatusEnabled {
				if !ability.Enabled || row.priority(ch) > ability.Priority {
					ability.Enabled = true
					ability.Priority, ability.Weight = row.priority(ch), row.weight(ch)
				} else if row.priority(ch) == ability.Priority {
					ability.Weight += row.weight(ch)
				}
			}
			abilities[key] = ability
		}
	}
	rows := make([]Ability, 0, len(abilities))
	for _, ability := range abilities {
		rows = append(rows, ability)
	}
	if len(rows) == 0 {
		return nil
	}
	// GORM's true default skips false on struct inserts.
	columns := make([]map[string]any, 0, len(rows))
	for _, a := range rows {
		columns = append(columns, map[string]any{"channel_id": a.ChannelID, "model": a.Model, "group": a.Group, "enabled": a.Enabled, "priority": a.Priority, "weight": a.Weight})
	}
	return tx.Model(&Ability{}).CreateInBatches(columns, 100).Error
}

// Recheck the selected instance before sending. Already-sent attempts keep their
// captured route and unaffected instances continue to use their own revision.
func verifyLocalResourceAttempt(ctx context.Context, ch *Channel, group, name, key, protocol string) error {
	return readSnapshot(DB.WithContext(ctx), func(tx *gorm.DB) error {
		var current Channel
		if err := tx.First(&current, ch.ID).Error; err != nil {
			return err
		}
		if !current.LocalResources || current.Status != common.ChannelStatusEnabled || !supportsLocalResources(&current) ||
			ChannelEndpointGeneration(&current) != ChannelEndpointGeneration(ch) {
			return ErrLocalResourceConflict
		}
		var count int64
		if err := tx.Model(&Ability{}).Where("channel_id = ? AND model = ? AND \"group\" = ? AND enabled = TRUE", ch.ID, name, group).
			Where(resourceGatewayAbilityCondition("abilities")).Count(&count).Error; err != nil {
			return err
		}
		if count == 0 {
			return ErrLocalResourceConflict
		}
		var row LocalResourceInstance
		if err := tx.First(&row, "id = ? AND channel_id = ?", ch.RuntimeLocalResource.ID, ch.ID).Error; err != nil {
			return err
		}
		if row.Revision != ch.RuntimeLocalResource.Revision || row.Model != name || !row.allows(&current, group, protocol) {
			return ErrLocalResourceConflict
		}
		keys, statuses := current.Keys(), current.KeyStatuses()
		if len(keys) == 0 && key == "" {
			return nil
		}
		for i, candidate := range keys {
			if candidate == key && (i >= len(statuses) || statuses[i] == common.StatusEnabled) {
				return nil
			}
		}
		return ErrLocalResourceConflict
	})
}
