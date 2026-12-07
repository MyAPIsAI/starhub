package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"reflect"
	"sort"
	"starhub/pkg/pricingtime"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ModelEnrichment doubles as a durable, leased work item. Its revision protects
// bindings and administrator actions independently of the catalog revision.
type ModelEnrichment struct {
	Generation      string `gorm:"size:64;index" json:"generation"`
	Model           string `gorm:"primaryKey;size:128" json:"model"`
	Provider        string `gorm:"size:32" json:"provider"`
	OfficialModel   string `gorm:"size:128" json:"official_model"`
	Region          string `gorm:"size:32" json:"region"`
	Version         string `gorm:"size:128" json:"version"`
	ManualBinding   bool   `json:"manual_binding"`
	IdentitySources string `gorm:"type:text" json:"identity_sources"`
	Conflicts       string `gorm:"type:text" json:"conflicts"`
	Revision        int64  `gorm:"not null;default:1" json:"revision"`
	Locked          bool   `json:"locked"`
	TypeStatus      string `gorm:"size:32" json:"type_status"`
	PriceStatus     string `gorm:"size:32" json:"price_status"`
	LastError       string `gorm:"size:256" json:"last_error"`
	FetchedAt       int64  `json:"fetched_at"`
	TypeFetchedAt   int64  `json:"type_fetched_at"`
	NextAttemptAt   int64  `gorm:"index" json:"next_attempt_at"`
	Attempts        int    `json:"attempts"`
	LeaseUntil      int64  `gorm:"index" json:"-"`
	LeaseToken      string `gorm:"size:64" json:"-"`
	Applied         string `gorm:"type:text" json:"-"`
	ManualFields    string `gorm:"type:text" json:"-"`
	Snapshot        string `gorm:"type:text" json:"snapshot"`
}

type OfficialPriceVariant struct {
	Name       string            `json:"name"`
	Conditions string            `json:"conditions"`
	Prices     map[string]string `json:"prices"`
}

// OfficialModelData is display-only provenance, never a billing configuration.
type OfficialModelData struct {
	IdentitySources  []ModelIdentitySource  `json:"identity_sources,omitempty"`
	Provider         string                 `json:"provider"`
	ID               string                 `json:"id"`
	Aliases          []string               `json:"aliases,omitempty"`
	Version          string                 `json:"version"`
	Region           string                 `json:"region"`
	ModelType        string                 `json:"model_type"`
	InputModalities  []string               `json:"input_modalities"`
	OutputModalities []string               `json:"output_modalities"`
	TypeSourceURL    string                 `json:"type_source_url"`
	TypeRetrievedAt  string                 `json:"type_retrieved_at"`
	TypeContentHash  string                 `json:"type_content_hash"`
	TypeError        string                 `json:"type_error,omitempty"`
	PriceError       string                 `json:"price_error,omitempty"`
	PriceSourceURL   string                 `json:"price_source_url"`
	RetrievedAt      string                 `json:"retrieved_at"`
	ParserVersion    string                 `json:"parser_version"`
	ContentHash      string                 `json:"content_hash"`
	Currency         string                 `json:"currency"`
	Unit             string                 `json:"unit"`
	Conditions       string                 `json:"conditions"`
	Prices           map[string]string      `json:"prices"`
	Variants         []OfficialPriceVariant `json:"variants,omitempty"`
}

type OfficialCatalogCache struct {
	Provider    string `gorm:"primaryKey;size:32"`
	Snapshot    string `gorm:"type:text"`
	FetchedAt   int64
	NextFetchAt int64
	LastError   string
}

func ValidModelType(v string) bool {
	switch v {
	case "", "text", "embedding", "rerank", "image", "audio", "video":
		return true
	}
	return false
}

func ValidateOfficialModelData(data *OfficialModelData) error {
	if data == nil || data.ID == "" || len(data.ID) > 128 || !ValidModelType(data.ModelType) || data.ModelType != "" && ModelTypeFromModalities(data.InputModalities, data.OutputModalities) != data.ModelType || data.Region != "global" || data.Currency != "USD" || data.Unit != "per_million_tokens" {
		return fmt.Errorf("invalid official model identity or units")
	}
	allowed := map[string]string{"deepseek": "api-docs.deepseek.com", "zai": "docs.z.ai", "kimi": "platform.kimi.ai"}
	host, ok := allowed[data.Provider]
	if !ok {
		return fmt.Errorf("unsupported official provider")
	}
	for _, raw := range []string{data.TypeSourceURL, data.PriceSourceURL} {
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "https" || u.Host != host || u.User != nil || u.RawQuery != "" || u.Fragment != "" || !strings.HasPrefix(u.Path, "/") {
			return fmt.Errorf("untrusted official source")
		}
	}
	at, err := time.Parse(time.RFC3339, data.RetrievedAt)
	if err != nil || at.After(time.Now().Add(5*time.Minute)) {
		return fmt.Errorf("invalid official retrieval timestamp")
	}
	typeAt, typeErr := time.Parse(time.RFC3339, data.TypeRetrievedAt)
	if typeErr != nil || typeAt.After(time.Now().Add(5*time.Minute)) || len(data.TypeContentHash) != 64 {
		return fmt.Errorf("missing type provenance")
	}
	if data.Conditions == "" || len(data.Conditions) > 4096 || data.ParserVersion == "" || len(data.ContentHash) != 64 {
		return fmt.Errorf("missing official provenance")
	}
	validate := func(prices map[string]string) error {
		for key, value := range prices {
			if _, ok := officialPriceFields(&ModelMeta{})[key]; !ok {
				return fmt.Errorf("unsupported official price field")
			}
			if _, err := pricingtime.TokenPriceNano(value); err != nil {
				return err
			}
		}
		return nil
	}
	if err := validate(data.Prices); err != nil {
		return err
	}
	for _, variant := range data.Variants {
		if variant.Name == "" || variant.Conditions == "" {
			return fmt.Errorf("missing price conditions")
		}
		if err := validate(variant.Prices); err != nil {
			return err
		}
	}
	return nil
}

func scheduleModelEnrichment(tx *gorm.DB, names []string) error {
	for _, name := range uniqueModelNames(names) {
		entry := ModelEnrichment{Model: name, Generation: uuid.NewString(), Revision: 1, TypeStatus: "pending", PriceStatus: "pending"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&entry).Error; err != nil {
			return err
		}
	}
	return nil
}

// Backfill only queues existing metadata. It never creates metadata from a GET.
func QueueExistingModelEnrichment(ctx context.Context) error {
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockMetadataCatalog(tx); err != nil {
			return err
		}
		var names []string
		if err := tx.Model(&ModelMeta{}).Pluck("model", &names).Error; err != nil {
			return err
		}
		return scheduleModelEnrichment(tx, names)
	})
}

func attachModelEnrichment(tx *gorm.DB, rows []ModelMeta) error {
	if len(rows) == 0 {
		return nil
	}
	names := make([]string, 0, len(rows))
	for _, m := range rows {
		names = append(names, m.Model)
	}
	var states []ModelEnrichment
	if err := tx.Where("model IN ?", names).Find(&states).Error; err != nil {
		return err
	}
	byName := map[string]*ModelEnrichment{}
	for i := range states {
		byName[states[i].Model] = &states[i]
	}
	for i := range rows {
		rows[i].Enrichment = byName[rows[i].Model]
	}
	return nil
}

func ClaimModelEnrichment(ctx context.Context, now int64) (*ModelEnrichment, error) {
	var state ModelEnrichment
	err := DB.WithContext(ctx).Where("locked = ? AND next_attempt_at <= ? AND lease_until <= ?", false, now, now).Order("next_attempt_at, model").First(&state).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	token := uuid.NewString()
	updated := DB.WithContext(ctx).Model(&ModelEnrichment{}).Where("model = ? AND revision = ? AND locked = ? AND lease_until <= ? AND next_attempt_at <= ?", state.Model, state.Revision, false, now, now).
		Updates(map[string]any{"lease_token": token, "lease_until": now + 120})
	if updated.Error != nil {
		return nil, updated.Error
	}
	if updated.RowsAffected != 1 {
		return nil, nil
	}
	state.LeaseToken = token
	state.LeaseUntil = now + 120
	return &state, nil
}

func lockMetadataCatalog(tx *gorm.DB) error {
	r := tx.Model(&ModelMetadataState{}).Where("id = 1 AND revision >= 0 AND revision < ?", maxModelMetadataRevision).UpdateColumn("revision", gorm.Expr("revision"))
	if r.Error != nil {
		return r.Error
	}
	if r.RowsAffected != 1 {
		return ErrModelMetadataConflict
	}
	return nil
}

func enrichmentFields(meta *ModelMeta) map[string]any {
	values := map[string]any{"model_type": meta.ModelType, "official_reference": meta.OfficialReference}
	for key, field := range officialPriceFields(meta) {
		values[key] = *field
	}
	return values
}

func decodeOwnership(raw string) map[string]json.RawMessage {
	result := map[string]json.RawMessage{}
	_ = json.Unmarshal([]byte(raw), &result)
	return result
}

// A manual clear is also an override, so an empty value must not be refilled.
func protectManualEnrichment(tx *gorm.DB, before, after *ModelMeta) error {
	var state ModelEnrichment
	if err := tx.First(&state, "model = ?", after.Model).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	owned := decodeOwnership(state.Applied)
	manual := decodeOwnership(state.ManualFields)
	old, newValues := enrichmentFields(before), enrichmentFields(after)
	changed := false
	updates := map[string]any{}
	for key, value := range newValues {
		if !reflect.DeepEqual(old[key], value) {
			manual[key] = json.RawMessage("true")
			delete(owned, key)
			changed = true
			if key == "model_type" {
				updates["type_status"] = "manual"
			} else {
				updates["price_status"] = "manual"
			}
		}
	}
	if !changed {
		return nil
	}
	a, _ := json.Marshal(owned)
	m, _ := json.Marshal(manual)
	updates["applied"] = string(a)
	updates["manual_fields"] = string(m)
	if err := tx.Model(&state).Updates(updates).Error; err != nil {
		return err
	}
	return recordEnrichmentHistory(tx, after.Model, "manual", old, newValues, "")
}

func lockManualEnrichmentFields(tx *gorm.DB, name string, fields []string) error {
	var state ModelEnrichment
	if err := tx.First(&state, "model = ?", name).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	owned, manual := decodeOwnership(state.Applied), decodeOwnership(state.ManualFields)
	for _, key := range fields {
		delete(owned, key)
		manual[key] = json.RawMessage("true")
	}
	a, _ := json.Marshal(owned)
	m, _ := json.Marshal(manual)
	return tx.Model(&state).Updates(map[string]any{"applied": string(a), "manual_fields": string(m), "price_status": "manual"}).Error
}

func ConfigureModelEnrichment(ctx context.Context, name string, expected int64, provider, official, region, version string, locked bool, expectedCatalog ...int64) error {
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockMetadataCatalog(tx); err != nil {
			return err
		}
		if len(expectedCatalog) != 0 {
			var catalog ModelMetadataState
			if err := tx.First(&catalog, 1).Error; err != nil {
				return err
			}
			if catalog.Revision != expectedCatalog[0] {
				return ErrModelMetadataConflict
			}
		}
		var meta ModelMeta
		if err := tx.First(&meta, "model = ?", name).Error; err != nil {
			return err
		}
		if err := scheduleModelEnrichment(tx, []string{name}); err != nil {
			return err
		}
		var state ModelEnrichment
		if err := tx.First(&state, "model = ?", name).Error; err != nil {
			return err
		}
		if state.Revision != expected || expected >= maxModelMetadataRevision {
			return ErrModelMetadataConflict
		}
		beforeState := state
		// Changing identity must not let the new provider overwrite the old source's values.
		if state.Provider != provider || state.OfficialModel != official || state.Region != region || state.Version != version {
			owned := decodeOwnership(state.Applied)
			fields := enrichmentFields(&meta)
			changed := false
			for key, previous := range owned {
				current, _ := json.Marshal(fields[key])
				if string(current) != string(previous) {
					continue
				}
				switch key {
				case "model_type":
					meta.ModelType = ""
				case "official_reference":
					meta.OfficialReference = ""
				default:
					if field, ok := officialPriceFields(&meta)[key]; ok {
						*field = nil
					}
				}
				changed = true
			}
			if changed {
				if err := tx.Save(&meta).Error; err != nil {
					return err
				}
				if err := tx.Model(&ModelMetadataState{}).Where("id = 1").UpdateColumn("revision", gorm.Expr("revision + 1")).Error; err != nil {
					return err
				}
			}
			state.Applied = ""
			state.Snapshot = ""
			state.FetchedAt = 0
			state.TypeFetchedAt = 0
		}
		state.Provider = provider
		state.ManualBinding = provider != ""
		state.IdentitySources = ""
		state.Conflicts = ""
		state.OfficialModel = official
		state.Region = region
		state.Version = version
		state.Locked = locked
		state.Revision++
		state.LeaseToken = ""
		state.LeaseUntil = 0
		state.NextAttemptAt = 0
		state.Attempts = 0
		state.LastError = ""
		state.TypeStatus = "pending"
		state.PriceStatus = "pending"
		if locked {
			state.TypeStatus = "locked"
			state.PriceStatus = "locked"
		}
		if err := tx.Save(&state).Error; err != nil {
			return err
		}
		return recordEnrichmentHistory(tx, state.Model, "configuration", beforeState, state, "")
	})
}

func FinishModelEnrichment(ctx context.Context, claim *ModelEnrichment, data *OfficialModelData, failure string, stale bool, next int64) error {
	if data != nil {
		if err := ValidateOfficialModelData(data); err != nil {
			return err
		}
	}
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockMetadataCatalog(tx); err != nil {
			return err
		}
		var state ModelEnrichment
		if err := tx.First(&state, "model = ?", claim.Model).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		} else if err != nil {
			return err
		}
		if state.Revision != claim.Revision || state.LeaseToken != claim.LeaseToken || state.Locked {
			return nil
		}
		if data != nil && len(data.IdentitySources) > 0 {
			sources, err := officialModelSourcesTx(tx, claim.Model, data, state.ManualBinding)
			if err != nil {
				return err
			}
			if !reflect.DeepEqual(sources, data.IdentitySources) {
				return ErrModelMetadataConflict
			}
		}
		var meta ModelMeta
		if err := tx.First(&meta, "model = ?", claim.Model).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return tx.Delete(&state).Error
		} else if err != nil {
			return err
		}
		state.LeaseUntil = 0
		state.LeaseToken = ""
		state.NextAttemptAt = next
		state.LastError = failure
		beforeState := state
		if data == nil {
			state.Attempts++
			state.TypeStatus = "unmatched"
			state.PriceStatus = "unmatched"
			if state.Provider != "" {
				state.TypeStatus = "failed"
				state.PriceStatus = "failed"
			}
			if state.Snapshot != "" {
				if state.TypeFetchedAt > 0 {
					state.TypeStatus = "stale"
				}
				if state.FetchedAt > 0 {
					state.PriceStatus = "stale"
				}
			}
			if state.Provider == "" {
				hint, source, err := readChannelTypeHint(tx, meta.Model)
				if err != nil {
					return err
				}
				if hint != "" {
					owned, manual := decodeOwnership(state.Applied), decodeOwnership(state.ManualFields)
					current, _ := json.Marshal(meta.ModelType)
					previous, auto := owned["model_type"]
					if _, blocked := manual["model_type"]; !blocked && (meta.ModelType == "" || auto && string(previous) == string(current)) {
						if meta.ModelType != hint {
							meta.ModelType = hint
							if err := tx.Save(&meta).Error; err != nil {
								return err
							}
							if err := tx.Model(&ModelMetadataState{}).Where("id = 1").UpdateColumn("revision", gorm.Expr("revision + 1")).Error; err != nil {
								return err
							}
						}
						value, _ := json.Marshal(hint)
						owned["model_type"] = value
						raw, _ := json.Marshal(owned)
						state.Applied = string(raw)
						state.TypeStatus = "observed"
						state.TypeFetchedAt = time.Now().Unix()
						state.Snapshot = source
					} else {
						state.TypeStatus = "manual"
					}
				}
			}
			if err := tx.Save(&state).Error; err != nil {
				return err
			}
			return recordEnrichmentHistory(tx, state.Model, "attempt", beforeState, state, "")
		}
		if state.Provider != "" && (state.Provider != data.Provider || state.OfficialModel != data.ID || state.Region != data.Region || state.Version != "" && state.Version != data.Version) {
			return fmt.Errorf("official model binding changed")
		}
		state.Provider = data.Provider
		state.OfficialModel = data.ID
		state.Region = data.Region
		state.Version = data.Version
		identities, _ := json.Marshal(data.IdentitySources)
		state.IdentitySources = string(identities)
		owned := decodeOwnership(state.Applied)
		manual := decodeOwnership(state.ManualFields)
		changed := false
		allow := func(key string, current any, empty bool) bool {
			if _, ok := manual[key]; ok {
				return false
			}
			raw, _ := json.Marshal(current)
			if previous, ok := owned[key]; ok {
				return string(previous) == string(raw)
			}
			return empty
		}
		remember := func(key string, value any) { raw, _ := json.Marshal(value); owned[key] = raw }
		var previous OfficialModelData
		_ = json.Unmarshal([]byte(state.Snapshot), &previous)
		merged := *data
		typeAt, _ := time.Parse(time.RFC3339, data.TypeRetrievedAt)
		priceAt, _ := time.Parse(time.RFC3339, data.RetrievedAt)
		typeFailed := data.TypeError != "" || stale && data.PriceError == ""
		priceFailed := data.PriceError != "" || stale && data.TypeError == ""
		priorType := previous.TypeSourceURL != "" && previous.ModelType != ""
		acceptType := data.ModelType != "" && typeAt.After(time.Now().Add(-30*24*time.Hour)) && (!priorType || typeAt.Unix() >= state.TypeFetchedAt && !typeFailed)
		acceptPrice := len(data.Prices) > 0 && priceAt.After(time.Now().Add(-30*24*time.Hour)) && priceAt.Unix() >= state.FetchedAt && (state.FetchedAt == 0 || !priceFailed)
		var conflicts []ModelEnrichmentConflict
		var priorConflicts []ModelEnrichmentConflict
		_ = json.Unmarshal([]byte(state.Conflicts), &priorConflicts)
		for _, conflict := range priorConflicts {
			if conflict.Field == "model_type" && !acceptType || conflict.Field != "model_type" && !acceptPrice {
				conflicts = append(conflicts, conflict)
			}
		}
		if acceptType {
			if allow("model_type", meta.ModelType, meta.ModelType == "") {
				if meta.ModelType != data.ModelType {
					changed = true
				}
				meta.ModelType = data.ModelType
				remember("model_type", meta.ModelType)
				state.TypeStatus = "complete"
			} else {
				state.TypeStatus = "manual"
				if meta.ModelType != data.ModelType {
					conflicts = append(conflicts, ModelEnrichmentConflict{Field: "model_type", Current: meta.ModelType, Candidate: data.ModelType})
				}
			}
			if typeFailed && state.TypeStatus == "complete" {
				state.TypeStatus = "stale"
			}
			state.TypeFetchedAt = typeAt.Unix()
		} else {
			merged.ModelType, merged.InputModalities, merged.OutputModalities = previous.ModelType, previous.InputModalities, previous.OutputModalities
			merged.TypeSourceURL, merged.TypeRetrievedAt, merged.TypeContentHash = previous.TypeSourceURL, previous.TypeRetrievedAt, previous.TypeContentHash
			state.TypeStatus = "failed"
			if priorType {
				state.TypeStatus = "stale"
			}
		}
		if acceptPrice {
			state.PriceStatus = "complete"
			for key, value := range data.Prices {
				field, ok := officialPriceFields(&meta)[key]
				if !ok {
					return fmt.Errorf("unsupported official price field")
				}
				if !allow(key, *field, *field == nil) {
					state.PriceStatus = "manual"
					var candidate float64
					if _, err := fmt.Sscan(value, &candidate); err != nil {
						return err
					}
					if *field == nil || **field != candidate {
						conflicts = append(conflicts, ModelEnrichmentConflict{Field: key, Current: *field, Candidate: value})
					}
					continue
				}
				var p float64
				if _, err := fmt.Sscan(value, &p); err != nil {
					return err
				}
				if *field == nil || **field != p {
					changed = true
				}
				*field = &p
				remember(key, *field)
			}
			if state.PriceStatus == "complete" && allow("official_reference", meta.OfficialReference, meta.OfficialReference == "") {
				ref := OfficialReferenceRecord{SourceURL: data.PriceSourceURL, Currency: data.Currency, Unit: data.Unit, Conditions: data.Conditions, RetrievedAt: data.RetrievedAt, Prices: data.Prices}
				raw, _ := json.Marshal(ref)
				if meta.OfficialReference != string(raw) {
					changed = true
				}
				meta.OfficialReference = string(raw)
				remember("official_reference", meta.OfficialReference)
			} else {
				state.PriceStatus = "manual"
			}
			if priceFailed && state.PriceStatus == "complete" {
				state.PriceStatus = "stale"
			}
			state.FetchedAt = priceAt.Unix()
		} else {
			merged.Prices, merged.Variants = previous.Prices, previous.Variants
			merged.PriceSourceURL, merged.RetrievedAt, merged.ContentHash = previous.PriceSourceURL, previous.RetrievedAt, previous.ContentHash
			merged.Conditions, merged.Currency, merged.Unit, merged.ParserVersion = previous.Conditions, previous.Currency, previous.Unit, previous.ParserVersion
			state.PriceStatus = "failed"
			if state.FetchedAt > 0 {
				state.PriceStatus = "stale"
			}
		}
		if changed {
			if err := tx.Save(&meta).Error; err != nil {
				return err
			}
			if err := tx.Model(&ModelMetadataState{}).Where("id = 1").UpdateColumn("revision", gorm.Expr("revision + 1")).Error; err != nil {
				return err
			}
		}
		applied, _ := json.Marshal(owned)
		sort.Slice(conflicts, func(i, j int) bool { return conflicts[i].Field < conflicts[j].Field })
		snapshot, _ := json.Marshal(merged)
		state.Applied = string(applied)
		state.Snapshot = string(snapshot)
		differences, _ := json.Marshal(conflicts)
		state.Conflicts = string(differences)
		if failure == "" {
			state.Attempts = 0
		} else {
			state.Attempts++
		}
		if err := tx.Save(&state).Error; err != nil {
			return err
		}
		return recordEnrichmentHistory(tx, state.Model, "source", beforeState, state, state.Conflicts)
	})
}

// Channel declarations are useful display hints, but never certify official
// capabilities or grant access. Conflicting declarations stay unresolved.
func readChannelTypeHint(tx *gorm.DB, name string) (string, string, error) {
	var channels []Channel
	if err := tx.Select("id", "type", "models", "model_capabilities", "model_observations").Order("id").Find(&channels).Error; err != nil {
		return "", "", err
	}
	types := map[string]string{"LLM": "text", "VLM": "text", "ImageGeneration": "image", "VideoGeneration": "video", "Audio": "audio", "Embedding": "embedding"}
	var hint string
	var sources []map[string]any
	for _, ch := range channels {
		matched := false
		for _, m := range SplitList(ch.Models) {
			if m == name {
				matched = true
				break
			}
		}
		if !matched {
			continue
		}
		candidate := ""
		if ch.Type == 32 {
			candidate = types[ch.ModelCapabilities[name]]
		}
		observation := ch.ModelObservations[name]
		if observed := ModelTypeFromModalities(observation.InputModalities, observation.OutputModalities); observed != "" {
			if candidate != "" && candidate != observed {
				return "", "", nil
			}
			candidate = observed
		}
		if candidate == "" {
			continue
		}
		if hint != "" && hint != candidate {
			return "", "", nil
		}
		hint = candidate
		sources = append(sources, map[string]any{"channel_id": ch.ID, "domain": ch.ModelCapabilities[name], "observation": observation})
	}
	if hint == "" {
		return "", "", nil
	}
	raw, _ := json.Marshal(map[string]any{"channel_declarations": sources})
	return hint, string(raw), nil
}
