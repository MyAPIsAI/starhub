package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"gorm.io/gorm"

	"starhub/common"
	"starhub/setting"
)

const ResourcePublicationPreviewSchema = "exact_model_pairs_preview_v1"

const maxResourcePublicationPairs = 10000
const maxResourcePublicationIssues = 10000

type ResourceGatewayChannel struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Type   int      `json:"type"`
	Status int      `json:"status"`
	Models []string `json:"models"`
}

type ResourcePublicationContext struct {
	Schema                string                   `json:"schema"`
	Profile               string                   `json:"profile"`
	SupportedEndpoints    []string                 `json:"supported_endpoints"`
	ResourceRevision      int64                    `json:"resource_revision"`
	ChannelRevision       int64                    `json:"channel_revision"`
	OptionVersion         int64                    `json:"option_version"`
	Channels              []ResourceGatewayChannel `json:"channels"`
	PreviewOnly           bool                     `json:"preview_only"`
	PublishAvailable      bool                     `json:"publish_available"`
	AffectsGatewayRouting bool                     `json:"affects_gateway_routing"`
}

// Bindings are explicit: imported and current-channel sources are never guessed from gateway IDs.
type ResourceChannelBinding struct {
	SourceChannelID  string   `json:"source_channel_id"`
	GatewayChannelID string   `json:"gateway_channel_id"`
	SourceModels     []string `json:"source_models,omitempty"`
}

type ResourcePublicationPrecondition struct {
	ResourceRevision int64
	ChannelRevision  int64
	OptionVersion    int64
}

type ResourcePublicationPair struct {
	GatewayChannelID string `json:"gateway_channel_id"`
	Model            string `json:"model"`
	Group            string `json:"group"`
}

type ResourcePublicationIssue struct {
	ResourceID      string `json:"resource_id,omitempty"`
	SourceChannelID string `json:"source_channel_id,omitempty"`
	Group           string `json:"group,omitempty"`
	Code            string `json:"code"`
}

type ResourcePublicationExistingPair struct {
	ResourcePublicationPair
	Enabled bool   `json:"enabled"`
	Change  string `json:"change,omitempty"`
}

type ResourcePublicationRoute struct {
	Sources []ResourcePublicationSource `json:"sources,omitempty"`
	ResourcePublicationPair
	UpstreamModel     string   `json:"upstream_model,omitempty"`
	Protocols         []string `json:"protocols,omitempty"`
	Capabilities      []string `json:"capabilities"`
	ContextLength     int64    `json:"context_length"`
	GroupDefinitionID string   `json:"group_definition_id"`
}

type ResourcePublicationSource struct {
	Kind            string `json:"kind"`
	ResourceID      string `json:"resource_id"`
	SourceChannelID string `json:"source_channel_id"`
	SnapshotID      string `json:"snapshot_id"`
	Sequence        string `json:"sequence"`
	PublishedAt     string `json:"published_at,omitempty"`
}

type ResourcePublicationPreview struct {
	ResourcePublicationContext
	Ready          bool                              `json:"ready"`
	Bindings       []ResourceChannelBinding          `json:"bindings"`
	ProposedPairs  []ResourcePublicationPair         `json:"proposed_pairs"`
	ProposedRoutes []ResourcePublicationRoute        `json:"proposed_routes"`
	ReviewDigest   string                            `json:"review_digest"`
	ExistingPairs  []ResourcePublicationExistingPair `json:"existing_pairs"`
	Issues         []ResourcePublicationIssue        `json:"issues"`
}

type resourcePublicationState struct {
	context ResourcePublicationContext
	catalog *ResourceCatalog
	groups  map[string]ServiceGroupConfig
	deleted map[string]bool
	ratios  map[string]float64
}

func readResourcePublicationState(tx *gorm.DB) (*resourcePublicationState, error) {
	catalog, err := readResourceCatalog(tx)
	if err != nil {
		return nil, err
	}
	var channels ChannelConfigurationState
	if err := tx.First(&channels, 1).Error; err != nil {
		return nil, err
	}
	var options OptionRevision
	if err := tx.First(&options, 1).Error; err != nil {
		return nil, err
	}
	for _, version := range []int64{catalog.Revision, channels.Revision, options.Version} {
		if version < 0 || version > maxResourceRevision {
			return nil, fmt.Errorf("publication context version is unavailable")
		}
	}
	result := &resourcePublicationState{
		context: ResourcePublicationContext{Schema: ResourcePublicationPreviewSchema, Profile: ResourceGatewayTextProfile, SupportedEndpoints: []string{"/v1/chat/completions", "/v1/messages"}, ResourceRevision: catalog.Revision, ChannelRevision: channels.Revision, OptionVersion: options.Version, Channels: []ResourceGatewayChannel{}, PreviewOnly: true, PublishAvailable: true},
		catalog: catalog, groups: map[string]ServiceGroupConfig{}, deleted: map[string]bool{}, ratios: map[string]float64{},
	}
	var rows []Channel
	// Never load credential or endpoint columns into publication context objects.
	if err := tx.Select("id", "name", "type", "status", "models").Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		result.context.Channels = append(result.context.Channels, ResourceGatewayChannel{ID: strconv.FormatInt(row.ID, 10), Name: row.Name, Type: row.Type, Status: row.Status, Models: SplitList(row.Models)})
	}
	var ratio Option
	if err := tx.Where(map[string]any{"key": setting.OptionKeyGroupRatio}).First(&ratio).Error; err != nil {
		return nil, err
	}
	normalized, err := setting.NormalizeOption(setting.OptionKeyGroupRatio, ratio.Value)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(normalized), &result.ratios); err != nil || result.ratios == nil {
		return nil, fmt.Errorf("group pricing is unavailable")
	}
	var groups []ServiceGroupConfig
	if err := tx.Find(&groups).Error; err != nil {
		return nil, err
	}
	for _, group := range groups {
		result.groups[group.GroupID] = group
	}
	var deleted []ServiceGroupDeletion
	if err := tx.Find(&deleted).Error; err != nil {
		return nil, err
	}
	for _, group := range deleted {
		result.deleted[group.GroupID] = true
	}
	return result, nil
}

func ReadResourcePublicationContext(ctx context.Context) (*ResourcePublicationContext, error) {
	var result *ResourcePublicationContext
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		state, err := readResourcePublicationState(tx)
		if err == nil {
			result = &state.context
		}
		return err
	})
	return result, err
}

// PreviewResourcePublication is read-only and is not an authorization token for a later publish.
// A publisher must revalidate all dependencies and replace exact pairs atomically.
func PreviewResourcePublication(ctx context.Context, expected ResourcePublicationPrecondition, bindings []ResourceChannelBinding) (*ResourcePublicationPreview, error) {
	var preview *ResourcePublicationPreview
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		preview, err = previewResourcePublicationInTransaction(tx, expected, bindings)
		return err
	})
	if err != nil {
		return nil, err
	}
	return preview, err
}

func previewResourcePublicationInTransaction(tx *gorm.DB, expected ResourcePublicationPrecondition, bindings []ResourceChannelBinding) (*ResourcePublicationPreview, error) {
	for _, version := range []int64{expected.ResourceRevision, expected.ChannelRevision, expected.OptionVersion} {
		if version < 0 || version > maxResourceRevision {
			return nil, ErrInvalidResource
		}
	}
	if len(bindings) == 0 || len(bindings) > 500 {
		return nil, ErrInvalidResource
	}
	bound := map[string]int64{}
	targets := map[int64]bool{}
	for _, binding := range bindings {
		id, err := strconv.ParseInt(binding.GatewayChannelID, 10, 64)
		if !resourceText(binding.SourceChannelID, 128, true) || bound[binding.SourceChannelID] != 0 || err != nil || id <= 0 || strconv.FormatInt(id, 10) != binding.GatewayChannelID || targets[id] {
			return nil, ErrInvalidResource
		}
		bound[binding.SourceChannelID], targets[id] = id, true
	}
	var result *ResourcePublicationPreview
	err := func() error {
		state, err := readResourcePublicationState(tx)
		if err != nil {
			return err
		}
		if expected.ResourceRevision != state.context.ResourceRevision || expected.ChannelRevision != state.context.ChannelRevision || expected.OptionVersion != state.context.OptionVersion {
			return ErrResourceConflict
		}
		result = &ResourcePublicationPreview{ResourcePublicationContext: state.context, Bindings: append([]ResourceChannelBinding{}, bindings...), ProposedPairs: []ResourcePublicationPair{}, ProposedRoutes: []ResourcePublicationRoute{}, ExistingPairs: []ResourcePublicationExistingPair{}, Issues: []ResourcePublicationIssue{}}
		if state.context.ResourceRevision >= maxResourceRevision || state.context.ChannelRevision >= maxResourceRevision {
			result.Issues = append(result.Issues, ResourcePublicationIssue{Code: "publication_revision_exhausted"})
		}
		sort.Slice(result.Bindings, func(i, j int) bool { return result.Bindings[i].SourceChannelID < result.Bindings[j].SourceChannelID })
		gateway := map[string]ResourceGatewayChannel{}
		for _, ch := range state.context.Channels {
			gateway[ch.ID] = ch
		}
		sources := map[string]ResourceChannel{}
		if state.catalog.Snapshot != nil {
			for _, source := range state.catalog.Snapshot.Channels {
				sources[source.ID] = source
			}
		}
		// Current channel resources are projected as reviewed, exact-model sources.
		// The "channel:" namespace keeps them distinct from imported snapshot IDs.
		var resources []ResourceInstance
		placements := map[string]ResourcePlacement{}
		usedResourceIDs := map[string]bool{}
		if state.catalog.Snapshot != nil {
			resources = append(resources, state.catalog.Snapshot.Instances...)
			for _, resource := range resources {
				usedResourceIDs[resource.ID] = true
			}
		}
		for _, binding := range result.Bindings {
			if !strings.HasPrefix(binding.SourceChannelID, "channel:") {
				continue
			}
			id, parseErr := strconv.ParseInt(strings.TrimPrefix(binding.SourceChannelID, "channel:"), 10, 64)
			if parseErr != nil || id <= 0 || strconv.FormatInt(id, 10) != strings.TrimPrefix(binding.SourceChannelID, "channel:") || len(binding.SourceModels) == 0 {
				result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "unknown_source_channel"})
				continue
			}
			var source Channel
			if err := tx.Select("id", "name", "type", "status", "models", "local_resources").First(&source, id).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "unknown_source_channel"})
					continue
				}
				return err
			}
			if source.LocalResources {
				result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "local_instance_authority"})
				continue
			}
			models := map[string]bool{}
			for _, modelName := range SplitList(source.Models) {
				models[modelName] = true
			}
			seenModels := map[string]bool{}
			var abilities []Ability
			if err := tx.Where("channel_id = ? AND enabled = ?", id, true).Find(&abilities).Error; err != nil {
				return err
			}
			groupsByModel := map[string][]string{}
			for _, ability := range abilities {
				groupsByModel[ability.Model] = append(groupsByModel[ability.Model], ability.Group)
			}
			var metadata []ModelMeta
			if err := tx.Where("model IN ?", binding.SourceModels).Find(&metadata).Error; err != nil {
				return err
			}
			metadataByModel := map[string]ModelMeta{}
			for _, meta := range metadata {
				metadataByModel[meta.Model] = meta
			}
			protocol := resourceNativeProtocol(source.Type)
			sources[binding.SourceChannelID] = ResourceChannel{ID: binding.SourceChannelID, Name: source.Name, Provider: protocol, Enabled: source.Status == common.ChannelStatusEnabled}
			for index, modelName := range binding.SourceModels {
				if !resourceText(modelName, 128, true) || !models[modelName] || seenModels[modelName] {
					result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, ResourceID: modelName, Code: "model_alias_not_supported"})
					continue
				}
				seenModels[modelName] = true
				caps := []string{"text"}
				if source.Type != common.DefaultChannelType {
					caps = SplitList(metadataByModel[modelName].Tags)
					if !resourceEnums(caps, resourceAdvancedCapabilities...) {
						caps = nil
					}
				}
				for groupIndex, group := range groupsByModel[modelName] {
					resourceID := "current-" + strconv.FormatInt(id, 10) + "-" + strconv.Itoa(index) + "-" + strconv.Itoa(groupIndex)
					for suffix := 0; usedResourceIDs[resourceID]; suffix++ {
						resourceID = "current-" + strconv.FormatInt(id, 10) + "-" + strconv.Itoa(index) + "-" + strconv.Itoa(groupIndex) + "-" + strconv.Itoa(suffix+1)
					}
					usedResourceIDs[resourceID] = true
					instance := ResourceInstance{ID: resourceID, ChannelID: binding.SourceChannelID, UpstreamModel: modelName, CanonicalModel: modelName, Protocols: []string{protocol}, Capabilities: caps, ContextLength: metadataByModel[modelName].ContextLength, Status: "available"}
					resources = append(resources, instance)
					modelID := modelName
					placements[resourceID] = ResourcePlacement{ModelID: &modelID, GroupIDs: []string{group}, Enabled: true}
				}
			}
		}
		owners, err := readResourcePublicationOwners(tx, result.Bindings)
		if err != nil {
			return err
		}
		ownersByTarget := map[string]ResourceGatewayManagedChannel{}
		ownersBySource := map[string][]ResourceGatewayManagedChannel{}
		for _, owner := range owners {
			ownersByTarget[strconv.FormatInt(owner.ChannelID, 10)] = owner
			ownersBySource[owner.SourceChannelID] = append(ownersBySource[owner.SourceChannelID], owner)
		}
		for _, binding := range result.Bindings {
			if _, exists := sources[binding.SourceChannelID]; !exists {
				result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "unknown_source_channel"})
			}
			if _, exists := gateway[binding.GatewayChannelID]; !exists {
				result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "unknown_gateway_channel"})
			}
			var localTarget int64
			if err := tx.Model(&Channel{}).Where("id = ? AND local_resources = TRUE", binding.GatewayChannelID).Count(&localTarget).Error; err != nil {
				return err
			}
			if localTarget > 0 {
				result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "local_instance_authority"})
			}
			if owner, exists := ownersByTarget[binding.GatewayChannelID]; exists && owner.SourceChannelID != "" && owner.SourceChannelID != binding.SourceChannelID {
				result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "gateway_bound_to_other_source"})
			}
			for _, owner := range ownersBySource[binding.SourceChannelID] {
				if strconv.FormatInt(owner.ChannelID, 10) != binding.GatewayChannelID {
					result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "source_bound_to_other_gateway"})
					break
				}
			}
		}
		pairs := map[ResourcePublicationPair]bool{}
		routes := map[ResourcePublicationPair]ResourcePublicationRoute{}
		tooManyIssues := false
		issueLimitError := fmt.Errorf("%w: publication preview exceeds 10000 blocking issues", ErrInvalidResource)
		if len(resources) > 0 {
			for _, resource := range resources {
				if tooManyIssues {
					return issueLimitError
				}
				placement, direct := placements[resource.ID]
				if !direct {
					placement = state.catalog.Placements[resource.ID]
				}
				if !placement.Enabled {
					continue
				}
				issue := func(code, group string) {
					if len(result.Issues) >= maxResourcePublicationIssues {
						tooManyIssues = true
						return
					}
					result.Issues = append(result.Issues, ResourcePublicationIssue{ResourceID: resource.ID, SourceChannelID: resource.ChannelID, Group: group, Code: code})
				}
				id, exists := bound[resource.ChannelID]
				if !exists {
					issue("unbound_source_channel", "")
					continue
				}
				ch, exists := gateway[strconv.FormatInt(id, 10)]
				if !exists {
					continue
				}
				if !sources[resource.ChannelID].Enabled || resource.Status != "available" || ch.Status != common.ChannelStatusEnabled {
					issue("unavailable_resource_or_channel", "")
					continue
				}
				if placement.ModelID == nil || !concreteResourceModel(*placement.ModelID) || !concreteResourceModel(resource.UpstreamModel) {
					issue("model_alias_not_supported", "")
					continue
				}
				if !resourceText(*placement.ModelID, 128, true) {
					issue("gateway_model_id_not_supported", "")
					continue
				}
				if len(resource.Protocols) != 1 || resource.Protocols[0] != resourceNativeProtocol(ch.Type) || !resourceEnums(resource.Capabilities, resourceAdvancedCapabilities...) {
					issue("protocol_or_capability_not_supported", "")
					continue
				}
				advanced := ch.Type != common.DefaultChannelType || *placement.ModelID != resource.UpstreamModel || !previewTextCapabilities(resource.Capabilities)
				if advanced {
					result.Profile = ResourceGatewayAdvancedProfile
					result.SupportedEndpoints = []string{"/v1/chat/completions", "/v1/messages", "/v1/responses", "/v1/responses/compact", "/v1beta/models", "/v1/images/generations", "/v1/images/edits", "/v1/video/generations", "/v1/embeddings", "/v1/rerank", "/v1/audio/speech", "/v1/audio/transcriptions", "/v1/audio/translations"}
				}
				for _, group := range placement.GroupIDs {
					if resource.AllowedGroups != nil {
						allowed := false
						for _, candidate := range *resource.AllowedGroups {
							allowed = allowed || group == candidate
						}
						if !allowed {
							issue("group_outside_source_scope", group)
							continue
						}
					}
					definition, defined := state.groups[group]
					if !resourceText(group, 64, true) || state.ratios[group] <= 0 || state.deleted[group] || (defined && (definition.ID <= 0 || definition.Revision < 0 || definition.Revision > maxResourceRevision || !definition.Enabled || (definition.Visibility != "common" && definition.Visibility != "custom"))) {
						issue("group_unavailable_or_unpriced", group)
						continue
					}
					pair := ResourcePublicationPair{GatewayChannelID: ch.ID, Model: *placement.ModelID, Group: group}
					pairs[pair] = true
					candidate := ResourcePublicationRoute{ResourcePublicationPair: pair, Capabilities: append([]string{}, resource.Capabilities...), ContextLength: resource.ContextLength, GroupDefinitionID: strconv.FormatInt(definition.ID, 10)}
					source := ResourcePublicationSource{Kind: "direct_channel", ResourceID: resource.ID, SourceChannelID: resource.ChannelID, SnapshotID: "channel_configuration", Sequence: strconv.FormatInt(state.context.ChannelRevision, 10)}
					if !direct && state.catalog.Snapshot != nil {
						snapshot := state.catalog.Snapshot
						source.Kind = "inventory"
						source.SnapshotID = snapshot.ID
						source.Sequence = strconv.FormatInt(snapshot.Sequence, 10)
						source.PublishedAt = snapshot.PublishedAt
					}
					candidate.Sources = []ResourcePublicationSource{source}
					// All reviewed routes retain wire identity for conflict detection.
					candidate.UpstreamModel = resource.UpstreamModel
					candidate.Protocols = append([]string{}, resource.Protocols...)
					sort.Strings(candidate.Capabilities)
					caps, _ := json.Marshal(candidate.Capabilities)
					protocols, _ := json.Marshal(candidate.Protocols)
					if resourceGatewayPolicyForRoute(ResourceGatewayRoute{UpstreamModel: candidate.UpstreamModel, Protocols: string(protocols), Capabilities: string(caps), ContextLength: candidate.ContextLength, GroupDefinitionID: definition.ID}) == nil {
						issue("protocol_or_capability_not_supported", group)
						delete(pairs, pair)
						continue
					}
					if prior, exists := routes[pair]; exists {
						candidate = mergeResourcePublicationRoute(prior, candidate)
					}
					routes[pair] = candidate
					if len(candidate.Capabilities) == 0 {
						issue("incompatible_resource_constraints", group)
					}
					if len(pairs) > maxResourcePublicationPairs {
						return fmt.Errorf("%w: publication preview exceeds 10000 pairs", ErrInvalidResource)
					}
				}
			}
		}
		if tooManyIssues {
			return issueLimitError
		}
		for pair, route := range routes {
			if result.Profile == ResourceGatewayTextProfile {
				route.UpstreamModel = ""
				route.Protocols = nil
			}
			routes[pair] = route
			if len(route.Capabilities) == 0 {
				continue
			}
			result.ProposedPairs = append(result.ProposedPairs, pair)
			result.ProposedRoutes = append(result.ProposedRoutes, route)
		}
		usedTargets := map[string]bool{}
		for _, route := range result.ProposedRoutes {
			usedTargets[route.GatewayChannelID] = true
		}
		for _, binding := range result.Bindings {
			_, knownSource := sources[binding.SourceChannelID]
			_, knownTarget := gateway[binding.GatewayChannelID]
			if knownSource && knownTarget && !usedTargets[binding.GatewayChannelID] {
				if len(result.Issues) >= maxResourcePublicationIssues {
					return issueLimitError
				}
				result.Issues = append(result.Issues, ResourcePublicationIssue{SourceChannelID: binding.SourceChannelID, Code: "binding_without_supported_pairs"})
			}
		}
		if len(result.ProposedPairs) == 0 {
			if len(result.Issues) >= maxResourcePublicationIssues {
				return issueLimitError
			}
			result.Issues = append(result.Issues, ResourcePublicationIssue{Code: "no_supported_pairs"})
		}
		ids := make([]int64, 0, len(targets))
		for id := range targets {
			ids = append(ids, id)
		}
		var abilities []Ability
		if err := tx.Where("channel_id IN ?", ids).Limit(maxResourcePublicationPairs + 1).Find(&abilities).Error; err != nil {
			return err
		}
		if len(abilities) > maxResourcePublicationPairs {
			return fmt.Errorf("%w: publication preview exceeds 10000 pairs", ErrInvalidResource)
		}
		var published []ResourceGatewayRoute
		if err := tx.Where("channel_id IN ?", ids).Limit(maxResourcePublicationPairs + 1).Find(&published).Error; err != nil {
			return err
		}
		if len(published) > maxResourcePublicationPairs {
			return fmt.Errorf("%w: publication preview exceeds 10000 pairs", ErrInvalidResource)
		}
		publishedByPair := map[ResourcePublicationPair]ResourceGatewayRoute{}
		for _, route := range published {
			pair := ResourcePublicationPair{GatewayChannelID: strconv.FormatInt(route.ChannelID, 10), Model: route.Model, Group: route.Group}
			publishedByPair[pair] = route
		}
		for _, ability := range abilities {
			pair := ResourcePublicationPair{GatewayChannelID: strconv.FormatInt(ability.ChannelID, 10), Model: ability.Model, Group: ability.Group}
			change := "removed"
			if next, exists := routes[pair]; exists && len(next.Capabilities) > 0 {
				change = "updated"
				if prior, exists := publishedByPair[pair]; exists && samePublishedResourcePolicy(prior, next) {
					change = "retained"
				}
			}
			result.ExistingPairs = append(result.ExistingPairs, ResourcePublicationExistingPair{ResourcePublicationPair: pair, Enabled: ability.Enabled, Change: change})
		}
		sortPublicationPairs(result.ProposedPairs)
		sort.Slice(result.ProposedRoutes, func(i, j int) bool {
			return publicationPairLess(result.ProposedRoutes[i].ResourcePublicationPair, result.ProposedRoutes[j].ResourcePublicationPair)
		})
		sort.Slice(result.ExistingPairs, func(i, j int) bool {
			return publicationPairLess(result.ExistingPairs[i].ResourcePublicationPair, result.ExistingPairs[j].ResourcePublicationPair)
		})
		sort.Slice(result.Issues, func(i, j int) bool {
			a, b := result.Issues[i], result.Issues[j]
			if a.ResourceID != b.ResourceID {
				return a.ResourceID < b.ResourceID
			}
			if a.SourceChannelID != b.SourceChannelID {
				return a.SourceChannelID < b.SourceChannelID
			}
			if a.Group != b.Group {
				return a.Group < b.Group
			}
			return a.Code < b.Code
		})
		result.Ready = len(result.Issues) == 0
		return sealResourcePublicationPreview(state, result, owners)
	}()
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, fmt.Errorf("publication context is unavailable")
	}
	if err != nil {
		return nil, err
	}
	return result, err
}

func previewTextCapabilities(capabilities []string) bool {
	if len(capabilities) == 0 {
		return false
	}
	for _, capability := range capabilities {
		if capability != "text" && capability != "code" {
			return false
		}
	}
	return true
}

func sortPublicationPairs(pairs []ResourcePublicationPair) {
	sort.Slice(pairs, func(i, j int) bool {
		return publicationPairLess(pairs[i], pairs[j])
	})
}

func publicationPairLess(a, b ResourcePublicationPair) bool {
	if a.GatewayChannelID != b.GatewayChannelID {
		return a.GatewayChannelID < b.GatewayChannelID
	}
	if a.Model != b.Model {
		return a.Model < b.Model
	}
	return a.Group < b.Group
}
