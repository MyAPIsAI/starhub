package model

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"
	"starhub/setting"
)

var ErrModelIdentifierConflict = errors.New("model identifier migration changed; preview again")

type ModelIdentifierChange struct {
	PricingVersion int64 `gorm:"not null;default:0"`
	ID             int64 `gorm:"primaryKey"`
	ActorID        int64
	OldModel       string `gorm:"size:128;not null"`
	NewModel       string `gorm:"size:128;not null;index"`
	Digest         string `gorm:"size:64;not null;uniqueIndex"`
	Impact         string `gorm:"type:text;not null"`
	CreatedAt      int64  `gorm:"autoCreateTime"`
}
type ModelIdentifierPreview struct {
	Committed            bool                           `json:"committed,omitempty"`
	PricingVersion       int64                          `json:"pricing_version,omitempty"`
	LoadedVersion        int64                          `json:"loaded_version,omitempty"`
	ActivePricingVersion int64                          `json:"active_pricing_version,omitempty"`
	PricingReady         bool                           `json:"pricing_ready"`
	ReloadPending        bool                           `json:"reload_pending"`
	PricingPolicy        string                         `json:"pricing_policy,omitempty"`
	PricingConflicts     []ModelIdentifierPriceConflict `json:"pricing_conflicts,omitempty"`
	OldModel             string                         `json:"old_model"`
	NewModel             string                         `json:"new_model"`
	Digest               string                         `json:"digest"`
	Channels             int                            `json:"channels"`
	Tokens               int                            `json:"tokens"`
	Regions              int                            `json:"regions"`
	Placements           int                            `json:"placements"`
	InventoryModels      int                            `json:"inventory_models"`
	RoutingChains        int64                          `json:"routing_chains"`
	PricingOptions       []string                       `json:"pricing_options"`
	RepublishChannels    []string                       `json:"republish_channels"`
	AffinityReview       bool                           `json:"affinity_review"`
}
type identifierToken struct {
	ID              int64
	ModelLimits     string
	SmartCandidates string
	Revision        int64
}
type ModelIdentifierPriceConflict struct {
	Option string          `json:"option"`
	Source json.RawMessage `json:"source"`
	Target json.RawMessage `json:"target"`
}

const IdentifierPreserveSourcePricing = "preserve_source"

type identifierRegion struct {
	ID            string
	AllowedModels string
	Revision      int64
}
type identifierState struct {
	Meta             ModelMeta
	MetadataRevision int64
	ChannelRevision  int64
	OptionVersion    int64
	Channels         []Channel
	Tokens           []identifierToken
	Regions          []identifierRegion
	Catalog          ResourceCatalogRecord
	Snapshot         *ResourceSnapshot
	Placements       []ResourcePlacementRecord
	Owners           []ResourceGatewayManagedChannel
	Routes           []ResourceGatewayRoute
	Disables         []ChannelResourceDisable
	Chains           []RoutingChain
	Options          []Option
	NewOptions       map[string]string
	Republish        map[int64]bool
}

func replaceIdentifierList(raw, old, next string, retain bool) string {
	values := SplitList(raw)
	if !slices.Contains(values, old) {
		return raw
	}
	if retain {
		if !slices.Contains(values, next) {
			values = append(values, next)
		}
	} else {
		for i, value := range values {
			if value == old {
				values[i] = next
			}
		}
	}
	return strings.Join(uniqueModelNames(values), ",")
}

func readIdentifierState(tx *gorm.DB, old, next string) (*identifierState, *ModelIdentifierPreview, error) {
	state := &identifierState{NewOptions: map[string]string{}, Republish: map[int64]bool{}}
	preview := &ModelIdentifierPreview{OldModel: old, NewModel: next, PricingOptions: []string{}, RepublishChannels: []string{}}
	if !resourceText(old, 128, true) || !resourceText(next, 128, true) || !concreteResourceModel(old) || !concreteResourceModel(next) || old == next || strings.ContainsAny(next, ",\n\r") {
		return nil, nil, fmt.Errorf("choose a distinct concrete model ID of 1 to 128 characters")
	}
	if err := tx.Where("model = ?", old).First(&state.Meta).Error; err != nil {
		return nil, nil, fmt.Errorf("source model is not registered")
	}
	var collision int64
	if err := tx.Model(&ModelMeta{}).Where("model = ?", next).Count(&collision).Error; err != nil {
		return nil, nil, err
	}
	if collision > 0 {
		return nil, nil, fmt.Errorf("target model already exists; merging model identities is not supported")
	}
	var pending int64
	if err := tx.Model(&Task{}).Where("(model = ? OR requested_model = ?) AND "+PendingTaskSQL, old, old).Count(&pending).Error; err != nil {
		return nil, nil, err
	}
	if pending > 0 {
		return nil, nil, fmt.Errorf("unfinished tasks must complete before correcting this model ID")
	}
	var metadata ModelMetadataState
	var channelRevision ChannelConfigurationState
	var options OptionRevision
	for _, row := range []any{&metadata, &channelRevision, &options, &state.Catalog} {
		if err := tx.First(row, 1).Error; err != nil {
			return nil, nil, err
		}
	}
	state.MetadataRevision, state.ChannelRevision, state.OptionVersion = metadata.Revision, channelRevision.Revision, options.Version
	if metadata.Revision >= maxModelMetadataRevision || channelRevision.Revision >= maxResourceRevision || state.Catalog.Revision >= maxResourceRevision {
		return nil, nil, ErrModelIdentifierConflict
	}
	if options.Version < 0 || options.Version >= maxResourceRevision-8 {
		return nil, nil, ErrModelIdentifierConflict
	}
	var allChannels []Channel
	if err := tx.Order("id").Find(&allChannels).Error; err != nil {
		return nil, nil, err
	}
	if err := tx.Order("channel_id").Find(&state.Owners).Error; err != nil {
		return nil, nil, err
	}
	if err := tx.Order("channel_id, model, \"group\"").Find(&state.Routes).Error; err != nil {
		return nil, nil, err
	}
	owners := map[int64]ResourceGatewayManagedChannel{}
	for _, owner := range state.Owners {
		owners[owner.ChannelID] = owner
	}
	sourceIDs := map[string]bool{}
	if state.Catalog.Snapshot != "" {
		var snapshot ResourceSnapshot
		if err := json.Unmarshal([]byte(state.Catalog.Snapshot), &snapshot); err != nil {
			return nil, nil, err
		}
		state.Snapshot = &snapshot
		for _, resource := range snapshot.Instances {
			if resource.CanonicalModel == next {
				return nil, nil, fmt.Errorf("target model is already referenced by inventory")
			}
			if resource.CanonicalModel == old {
				preview.InventoryModels++
				sourceIDs[resource.ChannelID] = true
			}
		}
	}
	if err := tx.Order("resource_id").Find(&state.Placements).Error; err != nil {
		return nil, nil, err
	}
	for _, row := range state.Placements {
		if row.ModelID != nil {
			if *row.ModelID == next {
				return nil, nil, fmt.Errorf("target model is already placed")
			}
			if *row.ModelID == old {
				preview.Placements++
				if state.Snapshot != nil {
					for _, resource := range state.Snapshot.Instances {
						if resource.ID == row.ResourceID {
							sourceIDs[resource.ChannelID] = true
						}
					}
				}
			}
		}
	}
	for _, owner := range state.Owners {
		if sourceIDs[owner.SourceChannelID] {
			state.Republish[owner.ChannelID] = true
		}
	}
	for _, route := range state.Routes {
		if route.Model == next {
			return nil, nil, fmt.Errorf("target model already has a published route")
		}
		if route.Model == old {
			state.Republish[route.ChannelID] = true
		}
	}
	for _, ch := range allChannels {
		if ch.LocalResources && slices.Contains(SplitList(ch.Models), old) {
			return nil, nil, fmt.Errorf("update the affected local resource mappings before changing this model identifier")
		}
		if slices.Contains(SplitList(ch.Models), next) {
			return nil, nil, fmt.Errorf("target model already appears in channel configuration")
		}
		affected := slices.Contains(SplitList(ch.Models), old)
		if affected {
			if _, managed := owners[ch.ID]; managed {
				state.Republish[ch.ID] = true
			}
		}
		if !affected && !state.Republish[ch.ID] {
			continue
		}
		candidate := ch
		candidate.Models = replaceIdentifierList(ch.Models, old, next, false)
		if _, managed := owners[ch.ID]; !managed {
			if err := validateTaskPluginChannel(tx, &candidate); err != nil {
				return nil, nil, fmt.Errorf("channel %s: update the plugin declaration first: %w", ch.Name, err)
			}
		}
		state.Channels = append(state.Channels, ch)
		if state.Republish[ch.ID] {
			preview.RepublishChannels = append(preview.RepublishChannels, fmt.Sprintf("%d · %s", ch.ID, ch.Name))
		}
	}
	preview.Channels = len(state.Channels)
	var sourceAbilities []Ability
	if err := tx.Where("model IN ?", []string{old, next}).Find(&sourceAbilities).Error; err != nil {
		return nil, nil, err
	}
	for _, ability := range sourceAbilities {
		if ability.Model == next {
			return nil, nil, fmt.Errorf("target model already has channel grants")
		}
		matched := false
		for _, ch := range state.Channels {
			if ch.ID == ability.ChannelID {
				matched = true
				break
			}
		}
		if !matched {
			return nil, nil, fmt.Errorf("source model has inconsistent channel grants; rebuild its channel configuration first")
		}
	}
	var tokens []identifierToken
	if err := tx.Model(&Token{}).Select("id, model_limits, smart_candidates, revision").Order("id").Find(&tokens).Error; err != nil {
		return nil, nil, err
	}
	for _, token := range tokens {
		if slices.Contains(SplitList(token.ModelLimits), next) || slices.Contains(SplitList(token.SmartCandidates), next) {
			return nil, nil, fmt.Errorf("target model is already referenced by a key policy")
		}
		if slices.Contains(SplitList(token.ModelLimits), old) || slices.Contains(SplitList(token.SmartCandidates), old) {
			if len(replaceIdentifierList(token.ModelLimits, old, next, true)) > 1024 || len(replaceIdentifierList(token.SmartCandidates, old, next, false)) > 1024 || token.Revision >= maxModelMetadataRevision {
				return nil, nil, fmt.Errorf("a key policy exceeds its size or revision limit")
			}
			state.Tokens = append(state.Tokens, token)
		}
	}
	preview.Tokens = len(state.Tokens)
	var regions []identifierRegion
	if err := tx.Model(&RegionProfile{}).Select("id, allowed_models, revision").Order("id").Find(&regions).Error; err != nil {
		return nil, nil, err
	}
	for _, region := range regions {
		if slices.Contains(SplitList(region.AllowedModels), next) {
			return nil, nil, fmt.Errorf("target model is already referenced by a region policy")
		}
		if slices.Contains(SplitList(region.AllowedModels), old) {
			if len(replaceIdentifierList(region.AllowedModels, old, next, true)) > 1024 || region.Revision >= maxResourceRevision {
				return nil, nil, fmt.Errorf("a region allowlist exceeds its limit")
			}
			state.Regions = append(state.Regions, region)
		}
	}
	preview.Regions = len(state.Regions)
	if err := tx.Where("model IN ?", []string{old, next}).Order("channel_id, model").Find(&state.Disables).Error; err != nil {
		return nil, nil, err
	}
	for _, row := range state.Disables {
		if row.Model == next {
			return nil, nil, fmt.Errorf("target model already has resource controls")
		}
	}
	if err := tx.Where("model = ?", old).Order("token_id, \"group\", chain_hash").Find(&state.Chains).Error; err != nil {
		return nil, nil, err
	}
	preview.RoutingChains = int64(len(state.Chains))
	keys := []string{setting.OptionKeyModelRatio, setting.OptionKeyCompletionRatio, setting.OptionKeyModelPrice, setting.OptionKeyModelPriceExpr, setting.OptionKeyModelTimePricing, setting.OptionKeyModelTimeTokenPrices, setting.OptionKeyRoutingAffinityRules, setting.OptionKeyModelBillingPolicies}
	if err := tx.Where(productionQuote(tx, "key")+" IN ?", keys).Order(productionQuote(tx, "key")).Find(&state.Options).Error; err != nil {
		return nil, nil, err
	}
	values := map[string]string{}
	for _, option := range state.Options {
		values[option.Key] = option.Value
	}
	baseInput, baseOutput := setting.BuiltinModelRatios(old)
	for _, key := range keys {
		raw := values[key]
		if key == setting.OptionKeyRoutingAffinityRules {
			preview.AffinityReview = raw != "" && raw != "[]"
			continue
		}
		entries := map[string]json.RawMessage{}
		if raw != "" {
			if err := json.Unmarshal([]byte(raw), &entries); err != nil {
				return nil, nil, err
			}
			if entries == nil {
				return nil, nil, fmt.Errorf("invalid stored model pricing map")
			}
		}
		target, targetExists := entries[next]
		value, exists := entries[old]
		if !exists && (key == setting.OptionKeyModelRatio || key == setting.OptionKeyCompletionRatio) {
			base := baseInput
			if key == setting.OptionKeyCompletionRatio {
				base = baseOutput
			}
			value, _ = json.Marshal(base)
			exists = true
		}
		if targetExists {
			source := value
			if !exists {
				source = json.RawMessage("null")
			}
			preview.PricingConflicts = append(preview.PricingConflicts, ModelIdentifierPriceConflict{Option: key, Source: source, Target: target})
			preview.PricingPolicy = IdentifierPreserveSourcePricing
		}
		if !exists && !targetExists {
			continue
		}
		delete(entries, old)
		delete(entries, next)
		if exists {
			entries[next] = value
		}
		encoded, err := json.Marshal(entries)
		if err != nil {
			return nil, nil, err
		}
		// This map is derived only by moving the reviewed source key above.
		// Preserve unchanged legacy expressions; normal option writes stay strict.
		normalize := setting.NormalizeOption
		if key == setting.OptionKeyModelPriceExpr {
			normalize = setting.NormalizeStoredOption
		}
		normalized, err := normalize(key, string(encoded))
		if err != nil {
			return nil, nil, err
		}
		state.NewOptions[key] = normalized
		preview.PricingOptions = append(preview.PricingOptions, key)
	}
	projected := map[string]string{}
	for key, value := range values {
		projected[key] = value
	}
	for key, value := range state.NewOptions {
		projected[key] = value
	}
	if err := setting.ValidateTokenPriceModes(projected); err != nil {
		return nil, nil, err
	}
	// Do not let request counters invalidate the review. Only configuration
	// fields, policy versions and the affected durable references are hashed.
	channelFacts := []any{}
	for _, ch := range state.Channels {
		channelFacts = append(channelFacts, struct {
			ID           int64
			Models       string
			Capabilities map[string]string
			Observations map[string]ChannelModelObservation
		}{ch.ID, ch.Models, ch.ModelCapabilities, ch.ModelObservations})
	}
	facts := []any{old, next, preview.PricingPolicy, state.Meta, state.MetadataRevision, state.ChannelRevision, state.OptionVersion, channelFacts, state.Tokens, state.Regions, state.Catalog, state.Placements, state.Owners, state.Routes, state.Disables, state.Chains, state.Options, state.NewOptions}
	encoded, err := json.Marshal(facts)
	if err != nil {
		return nil, nil, err
	}
	digest := sha256.Sum256(encoded)
	preview.Digest = hex.EncodeToString(digest[:])
	return state, preview, nil
}

func PreviewModelIdentifier(ctx context.Context, old, next string) (*ModelIdentifierPreview, error) {
	var preview *ModelIdentifierPreview
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		_, value, err := readIdentifierState(tx, old, next)
		preview = value
		return err
	})
	return preview, err
}

func CorrectModelIdentifier(ctx context.Context, old, next, digest string, actorID int64, pricingPolicy ...string) (*ModelIdentifierPreview, error) {
	policy := ""
	if len(pricingPolicy) > 1 {
		return nil, ErrModelIdentifierConflict
	}
	if len(pricingPolicy) == 1 {
		policy = pricingPolicy[0]
	}
	if policy != "" && policy != IdentifierPreserveSourcePricing {
		return nil, ErrModelIdentifierConflict
	}
	if len(digest) != 64 || actorID <= 0 {
		return nil, ErrModelIdentifierConflict
	}
	var result *ModelIdentifierPreview
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Match inventory writers' lock order, then serialize channel, metadata and
		// pricing changes before recomputing the reviewed plan under the writer lock.
		for _, row := range []any{&ResourceCatalogRecord{}, &ChannelConfigurationState{}, &ModelMetadataState{}} {
			locked := tx.Model(row).Where("id = 1").UpdateColumn("revision", gorm.Expr("revision"))
			if locked.Error != nil {
				return locked.Error
			}
			if locked.RowsAffected != 1 {
				return ErrModelIdentifierConflict
			}
		}
		if err := lockOptionRevisionTx(tx); err != nil {
			return err
		}
		var prior ModelIdentifierChange
		if err := tx.Where("digest = ?", digest).First(&prior).Error; err == nil {
			if prior.ActorID != actorID || prior.OldModel != old || prior.NewModel != next {
				return ErrModelIdentifierConflict
			}
			var preview ModelIdentifierPreview
			if json.Unmarshal([]byte(prior.Impact), &preview) != nil {
				return ErrModelIdentifierConflict
			}
			if preview.PricingPolicy != policy {
				return ErrModelIdentifierConflict
			}
			result = &preview
			result.PricingVersion = prior.PricingVersion
			return nil
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		state, preview, err := readIdentifierState(tx, old, next)
		if err != nil {
			return err
		}
		if preview.Digest != digest || preview.PricingPolicy != policy {
			return ErrModelIdentifierConflict
		}
		result = preview
		replacement := state.Meta
		replacement.Model = next
		replacement.AutoRegistered = false
		if err := tx.Create(&replacement).Error; err != nil {
			return err
		}
		if err := tx.Where("model = ?", old).Delete(&ModelMeta{}).Error; err != nil {
			return err
		}
		if err := tx.Model(&ModelEnrichment{}).Where("model = ?", old).Updates(map[string]any{"model": next, "revision": gorm.Expr("revision + 1"), "lease_token": "", "lease_until": 0, "next_attempt_at": 0}).Error; err != nil {
			return err
		}
		if err := tx.Model(&ModelMetadataState{}).Where("id = 1").UpdateColumn("revision", state.MetadataRevision+1).Error; err != nil {
			return err
		}
		for _, token := range state.Tokens {
			update := tx.Model(&Token{}).Where("id = ? AND revision = ?", token.ID, token.Revision).Updates(map[string]any{"model_limits": replaceIdentifierList(token.ModelLimits, old, next, true), "smart_candidates": replaceIdentifierList(token.SmartCandidates, old, next, false), "revision": token.Revision + 1})
			if update.Error != nil {
				return update.Error
			}
			if update.RowsAffected != 1 {
				return ErrModelIdentifierConflict
			}
		}
		for _, region := range state.Regions {
			update := tx.Model(&RegionProfile{}).Where("id = ? AND revision = ?", region.ID, region.Revision).Updates(map[string]any{"allowed_models": replaceIdentifierList(region.AllowedModels, old, next, true), "revision": region.Revision + 1})
			if update.Error != nil {
				return update.Error
			}
			if update.RowsAffected != 1 {
				return ErrModelIdentifierConflict
			}
		}
		if err := tx.Model(&RoutingChain{}).Where("model = ?", old).Update("model", next).Error; err != nil {
			return err
		}
		if err := tx.Model(&ChannelResourceDisable{}).Where("model = ?", old).Update("model", next).Error; err != nil {
			return err
		}
		for id := range state.Republish {
			if err := revokeResourceGatewayChannel(tx, id); err != nil {
				return err
			}
			if err := tx.Where("channel_id = ?", id).Delete(&Ability{}).Error; err != nil {
				return err
			}
		}
		for _, ch := range state.Channels {
			// Managed channel model names describe upstream identity. Their canonical
			// placements move below and the changed publication requires a new review.
			if !state.Republish[ch.ID] {
				ch.Models = replaceIdentifierList(ch.Models, old, next, false)
				if value, ok := ch.ModelCapabilities[old]; ok {
					delete(ch.ModelCapabilities, old)
					ch.ModelCapabilities[next] = value
				}
				if value, ok := ch.ModelObservations[old]; ok {
					delete(ch.ModelObservations, old)
					ch.ModelObservations[next] = value
				}
			}
			ch.ProtocolProbes = nil
			ch.ResponsesProbeStates = nil
			if err := tx.Model(&ch).Select("Models", "ModelCapabilities", "ModelObservations", "ProtocolProbes", "ResponsesProbeStates").Updates(&ch).Error; err != nil {
				return err
			}
			if err := rebuildAbilities(tx, &ch); err != nil {
				return err
			}
		}
		if err := advanceChannelConfigurationRevision(tx); err != nil {
			return err
		}
		if err := tx.Model(&ResourcePlacementRecord{}).Where("model_id = ?", old).Update("model_id", next).Error; err != nil {
			return err
		}
		if state.Snapshot != nil {
			for index := range state.Snapshot.Instances {
				if state.Snapshot.Instances[index].CanonicalModel == old {
					state.Snapshot.Instances[index].CanonicalModel = next
				}
			}
			encoded, err := json.Marshal(state.Snapshot)
			if err != nil {
				return err
			}
			state.Catalog.Snapshot = string(encoded)
		}
		if preview.Placements > 0 || preview.InventoryModels > 0 || len(state.Republish) > 0 {
			if err := tx.Model(&ResourceCatalogRecord{}).Where("id = 1").Updates(map[string]any{"snapshot": state.Catalog.Snapshot, "revision": state.Catalog.Revision + 1, "updated_at": time.Now().Unix()}).Error; err != nil {
				return err
			}
		}
		// Remove conflicting target windows before adding a source per-call mode.
		// When migrating token windows, remove target per-call modes first instead.
		optionOrder := append([]string(nil), preview.PricingOptions...)
		var tokenWindows map[string]struct {
			Windows []json.RawMessage `json:"windows"`
		}
		_ = json.Unmarshal([]byte(state.NewOptions[setting.OptionKeyModelTimeTokenPrices]), &tokenWindows)
		if len(tokenWindows[next].Windows) == 0 && slices.Contains(optionOrder, setting.OptionKeyModelTimeTokenPrices) {
			optionOrder = append([]string{setting.OptionKeyModelTimeTokenPrices}, slices.DeleteFunc(optionOrder, func(key string) bool { return key == setting.OptionKeyModelTimeTokenPrices })...)
		}
		result.Committed = true
		result.PricingVersion = state.OptionVersion
		for _, key := range optionOrder {
			// readIdentifierState has validated these exact derived values in
			// this transaction and included them in the reviewed digest.
			version, err := saveNormalizedOptionTx(tx, key, state.NewOptions[key], actorID, -1)
			if err != nil {
				return err
			}
			result.PricingVersion = version
		}
		impact, err := json.Marshal(preview)
		if err != nil {
			return err
		}
		return tx.Create(&ModelIdentifierChange{ActorID: actorID, OldModel: old, NewModel: next, Digest: digest, Impact: string(impact), PricingVersion: result.PricingVersion}).Error
	})
	if err != nil {
		return nil, err
	}
	// A committed receipt is never reported as an uncommitted write failure.
	// Other processes independently fence their own request price snapshots.
	result.Committed = true
	result.ReloadPending = LoadOptionsToSettings() != nil
	result.LoadedVersion = LoadedOptionVersion()
	result.ActivePricingVersion = setting.CurrentPricingVersion()
	result.PricingReady = result.ActivePricingVersion >= result.PricingVersion
	return result, nil
}
