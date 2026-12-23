package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"gorm.io/gorm"

	"starhub/common"
)

// Managed rows are durable ownership markers. Revocation never removes the marker,
// so ordinary channel rebuilds and same-ID recreation cannot restore legacy grants.
// Explicit release removes ownership and rebuilds ordinary channel grants.
type ResourceGatewayManagedChannel struct {
	ChannelID       int64  `gorm:"primaryKey;autoIncrement:false"`
	SourceChannelID string `gorm:"size:128;not null"`
	Active          bool   `gorm:"not null;default:false"`
	Profile         string `gorm:"size:64;not null;default:''"`
	PublicationID   int64  `gorm:"not null;default:0"`
}

type ResourceGatewayRoute struct {
	Sources           string `gorm:"type:text;not null;default:'[]'"`
	ChannelID         int64  `gorm:"primaryKey;autoIncrement:false"`
	UpstreamModel     string `gorm:"size:128;not null;default:''"`
	Protocols         string `gorm:"type:text;not null;default:'[]'"`
	Model             string `gorm:"primaryKey;size:128"`
	Group             string `gorm:"column:group;primaryKey;size:64"`
	Capabilities      string `gorm:"type:text;not null;default:'[]'"`
	ContextLength     int64  `gorm:"not null;default:0"`
	GroupDefinitionID int64  `gorm:"not null;default:0"`
}

// resourceGatewayAbilityCondition is applied in SQL before candidate limits.
// Aliases come only from static queries in this package, never request values.
func resourceGatewayAbilityCondition(alias string) string {
	return fmt.Sprintf(`(NOT EXISTS (
		SELECT 1 FROM channel_resource_disables crd WHERE crd.channel_id = %[1]s.channel_id AND crd.model = %[1]s.model
	) AND %[2]s)`, alias, resourceGatewayGrantCondition(alias))
}

// resourceGatewayGrantCondition keeps published resources visible when operationally closed.
func resourceGatewayGrantCondition(alias string) string {
	return fmt.Sprintf(`(NOT EXISTS (
		SELECT 1 FROM resource_gateway_managed_channels rgm WHERE rgm.channel_id = %[1]s.channel_id
	) OR EXISTS (
		SELECT 1 FROM resource_gateway_managed_channels rgm
		JOIN resource_gateway_routes rgr ON rgr.channel_id = rgm.channel_id
		WHERE rgm.channel_id = %[1]s.channel_id AND rgm.active = TRUE
		AND ((rgm.profile = 'openai_text_exact_v1' AND rgr.upstream_model = '' AND rgr.capabilities IN ('["text"]', '["code"]', '["code","text"]')) OR (rgm.profile = 'exact_resource_policy_v2' AND `+resourceAdvancedSQL("rgr")+`))
		AND rgr.context_length BETWEEN 0 AND 9007199254740991
		AND EXISTS (SELECT 1 FROM channels rgc WHERE rgc.id = rgm.channel_id AND ((rgm.profile = 'openai_text_exact_v1' AND rgc.type = 1) OR (rgm.profile = 'exact_resource_policy_v2' AND ((rgc.type IN (1,3,24,26,32,45) AND rgr.protocols = '["OpenAI"]') OR (rgc.type = 14 AND rgr.protocols = '["Anthropic"]') OR (rgc.type = 25 AND rgr.protocols = '["Gemini"]')))))
		AND `+resourceGatewayGroupCondition("rgr")+`
		AND rgr.model = %[1]s.model AND rgr."group" = %[1]s."group"
	))`, alias)
}

func resourceGatewayGroupCondition(alias string) string {
	return fmt.Sprintf(`(NOT EXISTS (
		SELECT 1 FROM service_group_deletions rgd WHERE rgd.group_id = %[1]s."group"
	) AND (
		(%[1]s.group_definition_id = 0 AND NOT EXISTS (
			SELECT 1 FROM service_group_configs rgs WHERE rgs.group_id = %[1]s."group"
		)) OR EXISTS (
			SELECT 1 FROM service_group_configs rgs
			WHERE rgs.group_id = %[1]s."group" AND rgs.id = %[1]s.group_definition_id
			AND rgs.id > 0 AND rgs.enabled = TRUE AND rgs.visibility IN ('common', 'custom')
		)
	))`, alias)
}

func addResourceGatewayAbilities(tx *gorm.DB, channel *Channel) (bool, error) {
	var managed ResourceGatewayManagedChannel
	err := tx.First(&managed, "channel_id = ?", channel.ID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !managed.Active || !validResourceProfile(managed.Profile) || resourceNativeProtocol(channel.Type) == "" {
		return true, nil
	}
	var routes []ResourceGatewayRoute
	if err := tx.Where("channel_id = ?", channel.ID).Where(resourceGatewayGroupCondition("resource_gateway_routes")).Find(&routes).Error; err != nil {
		return true, err
	}
	abilities := make([]Ability, 0, len(routes))
	for _, route := range routes {
		if resourceGatewayPolicyForRoute(route) == nil || (managed.Profile == ResourceGatewayTextProfile && route.UpstreamModel != "") || (managed.Profile == ResourceGatewayAdvancedProfile && (route.UpstreamModel == "" || route.Protocols != `["`+resourceNativeProtocol(channel.Type)+`"]`)) {
			continue
		}
		abilities = append(abilities, Ability{ChannelID: channel.ID, Model: route.Model, Group: route.Group, Enabled: channel.Status == common.ChannelStatusEnabled, Priority: channel.Priority, Weight: channel.Weight})
	}
	if len(abilities) == 0 {
		return true, nil
	}
	if err := tx.CreateInBatches(abilities, 100).Error; err != nil {
		return true, err
	}
	return true, applyChannelResourceDisables(tx, channel.ID)
}

func revokeResourceGatewayChannel(tx *gorm.DB, channelID int64) error {
	if err := tx.Model(&ResourceGatewayManagedChannel{}).Where("channel_id = ?", channelID).Update("active", false).Error; err != nil {
		return err
	}
	return tx.Where("channel_id = ?", channelID).Delete(&ResourceGatewayRoute{}).Error
}

func invalidateResourceGatewaySources(tx *gorm.DB, sources map[string]bool) error {
	return invalidateResourceGatewayRoutes(tx, sources, nil, nil)
}

// An inventory change only withdraws published grants that depend on it.
// Older publications without trustworthy provenance retain source-wide revocation.
// A true source entry forces source-wide revocation; a false entry checks each route.
func invalidateResourceGatewayRoutes(tx *gorm.DB, sources map[string]bool, resources map[string]map[string]ResourcePlacement, affected func(ResourceGatewayRoute, string) bool) error {
	if len(sources) == 0 {
		return nil
	}
	ids := make([]string, 0, len(sources))
	for id := range sources {
		ids = append(ids, id)
	}
	var managed []ResourceGatewayManagedChannel
	if err := tx.Where("source_channel_id IN ? AND active = ?", ids, true).Find(&managed).Error; err != nil {
		return err
	}
	if len(managed) == 0 {
		return nil
	}
	revisionAdvanced := false
	for _, entry := range managed {
		var routes []ResourceGatewayRoute
		if err := tx.Where("channel_id = ?", entry.ChannelID).Find(&routes).Error; err != nil {
			return err
		}
		withdrawAll := sources[entry.SourceChannelID]
		var withdraw []ResourceGatewayRoute
		if !withdrawAll {
			for _, route := range routes {
				var provenance []ResourcePublicationSource
				if json.Unmarshal([]byte(route.Sources), &provenance) != nil || len(provenance) == 0 {
					withdrawAll = true
					break
				}
				dependent := false
				for _, source := range provenance {
					placement, exists := resources[entry.SourceChannelID][source.ResourceID]
					if source.Kind != "inventory" || source.SourceChannelID != entry.SourceChannelID || !exists || !placement.Enabled || placement.ModelID == nil || *placement.ModelID != route.Model || !slices.Contains(placement.GroupIDs, route.Group) || source.SnapshotID == "" || source.Sequence == "" {
						withdrawAll = true
						break
					}
					dependent = dependent || affected(route, source.ResourceID)
				}
				if withdrawAll {
					break
				}
				if dependent {
					withdraw = append(withdraw, route)
				}
			}
		}
		if !withdrawAll && len(withdraw) == 0 {
			continue
		}
		if !revisionAdvanced {
			if err := advanceChannelConfigurationRevision(tx); err != nil {
				return err
			}
			revisionAdvanced = true
		}
		if withdrawAll || len(withdraw) == len(routes) {
			if err := revokeResourceGatewayChannel(tx, entry.ChannelID); err != nil {
				return err
			}
			if err := tx.Where("channel_id = ?", entry.ChannelID).Delete(&Ability{}).Error; err != nil {
				return err
			}
			continue
		}
		for _, route := range withdraw {
			if err := tx.Where("channel_id = ? AND model = ? AND \"group\" = ?", entry.ChannelID, route.Model, route.Group).Delete(&ResourceGatewayRoute{}).Error; err != nil {
				return err
			}
			if err := tx.Where("channel_id = ? AND model = ? AND \"group\" = ?", entry.ChannelID, route.Model, route.Group).Delete(&Ability{}).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

func sameResourceSet(a, b []string) bool {
	first, second := slices.Clone(a), slices.Clone(b)
	slices.Sort(first)
	slices.Sort(second)
	return slices.Equal(first, second)
}

func sameResourceGatewayIdentity(a, b ResourceInstance) bool {
	return a.ID == b.ID && a.ChannelID == b.ChannelID && a.Generation == b.Generation && a.CanonicalModel == b.CanonicalModel && a.UpstreamModel == b.UpstreamModel && a.Status == b.Status && a.ContextLength == b.ContextLength && sameResourceSet(a.Protocols, b.Protocols) && sameResourceSet(a.Capabilities, b.Capabilities) && sameResourceGroupScope(a.AllowedGroups, b.AllowedGroups)
}

func sameResourceGroupScope(a, b *[]string) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return sameResourceSet(*a, *b)
}

func inventoryResourcePlacements(catalog *ResourceCatalog) map[string]map[string]ResourcePlacement {
	resources := map[string]map[string]ResourcePlacement{}
	for _, resource := range catalog.Snapshot.Instances {
		if resources[resource.ChannelID] == nil {
			resources[resource.ChannelID] = map[string]ResourcePlacement{}
		}
		resources[resource.ChannelID][resource.ID] = catalog.Placements[resource.ID]
	}
	return resources
}

func invalidateResourceGatewayInventory(tx *gorm.DB, catalog *ResourceCatalog, next ResourceSnapshot) error {
	changed := map[string]bool{}
	previous := catalog.Snapshot
	if previous == nil {
		return nil
	}
	changedResources := map[string]bool{}
	channels := map[string]ResourceChannel{}
	resources := map[string]ResourceInstance{}
	for _, channel := range next.Channels {
		channels[channel.ID] = channel
	}
	for _, resource := range next.Instances {
		resources[resource.ID] = resource
	}
	for _, prior := range previous.Channels {
		current, exists := channels[prior.ID]
		if !exists || prior.Enabled != current.Enabled || prior.Provider != current.Provider || prior.EndpointGeneration != current.EndpointGeneration {
			changed[prior.ID] = true
		}
	}
	for _, prior := range previous.Instances {
		current, exists := resources[prior.ID]
		if !exists || !sameResourceGatewayIdentity(prior, current) {
			if !changed[prior.ChannelID] {
				changed[prior.ChannelID] = false
			}
			changedResources[prior.ID] = true
		}
	}
	return invalidateResourceGatewayRoutes(tx, changed, inventoryResourcePlacements(catalog), func(_ ResourceGatewayRoute, id string) bool { return changedResources[id] })
}
