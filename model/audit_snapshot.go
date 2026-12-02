package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"

	"gorm.io/gorm"
)

// Audit snapshots contain an explicit allowlist of configuration fields, never credentials or message bodies.
type AuditSnapshot struct {
	Exists   bool
	Revision int64
	Identity string
	Fields   map[string]string
}

func ReadAuditSnapshot(ctx context.Context, kind, key string) (*AuditSnapshot, error) {
	result := &AuditSnapshot{Fields: map[string]string{}}
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row any
		switch kind {
		case "listing":
			var listing ModelListing
			if err := tx.First(&listing, "model = ?", key).Error; err != nil {
				return err
			}
			result.Revision, result.Identity = listing.Revision, listing.Model
			row = map[string]any{"listed": listing.Listed}
		case "region":
			var profile RegionProfile
			if err := tx.First(&profile, "id = ?", key).Error; err != nil {
				return err
			}
			result.Revision, result.Identity = profile.Revision, profile.ID
			row = map[string]any{"name": profile.Name, "default_language": profile.DefaultLanguage, "supported_languages": profile.SupportedLanguages, "currency": profile.Currency, "timezone": profile.Timezone, "country_code": profile.CountryCode, "allowed_vendors": profile.AllowedVendors, "allowed_models": profile.AllowedModels, "auth_plugins": profile.AuthPlugins, "payment_plugins": profile.PaymentPlugins, "legal_version": profile.LegalVersion, "feature_flags": profile.FeatureFlags, "enabled": profile.Enabled}
		case "incident":
			var incident ServiceIncident
			if err := tx.First(&incident, "id = ?", key).Error; err != nil {
				return err
			}
			result.Revision, result.Identity = incident.Revision, strconv.FormatInt(incident.ID, 10)
			row = map[string]any{"status": incident.Status, "severity": incident.Severity, "component": incident.Component}
		case "group-routing":
			var policy RoutingGroupPolicy
			if err := tx.First(&policy, "group_id = ?", key).Error; err != nil {
				return err
			}
			result.Revision, result.Identity = policy.Revision, policy.GroupID
			row = map[string]any{"price_tier": policy.PriceTier, "minimum_quality": policy.MinimumQuality, "max_resource_ratio": policy.MaxResourceRatio, "require_scored": policy.RequireScored}
		case "group", "group-sla":
			var group ServiceGroupConfig
			if err := tx.First(&group, "group_id = ?", key).Error; err != nil {
				return err
			}
			result.Identity = strconv.FormatInt(group.ID, 10)
			if kind == "group-sla" {
				result.Revision = group.SLARevision
				row = map[string]any{"success_rate_ppm": group.SLASuccessPPM, "p95_latency_ms": group.SLAP95MS}
			} else {
				result.Revision = group.Revision
				row = map[string]any{"name": group.Name, "description": group.Description, "enabled": group.Enabled, "visibility": group.Visibility, "account_ids": group.AccountIDs, "multiplier": group.Multiplier}
			}
		default:
			return errors.New("unsupported audit snapshot")
		}
		encoded, err := json.Marshal(row)
		if err != nil {
			return err
		}
		var values map[string]json.RawMessage
		if err := json.Unmarshal(encoded, &values); err != nil {
			return err
		}
		for field, value := range values {
			result.Fields[field] = string(value)
		}
		result.Exists = true
		return nil
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return result, nil
	}
	return result, err
}

// DiffAuditSnapshots rejects ambiguous concurrent observations instead of attributing another writer's changes.
func DiffAuditSnapshots(before, after *AuditSnapshot, expected int64) []AuditFieldChange {
	if before == nil || after == nil || (before.Exists && before.Revision != expected) ||
		(before.Exists && after.Exists && (before.Identity != after.Identity || after.Revision != expected+1)) ||
		(!before.Exists && (!after.Exists || expected != 0 || after.Revision > 1)) {
		return nil
	}
	keys := map[string]bool{}
	for key := range before.Fields {
		keys[key] = true
	}
	for key := range after.Fields {
		keys[key] = true
	}
	changes := []AuditFieldChange{}
	for key := range keys {
		a, aok := before.Fields[key]
		b, bok := after.Fields[key]
		if aok == bok && a == b {
			continue
		}
		field := AuditFieldChange{Field: key}
		clip := func(value string) *string {
			if len(value) > 512 {
				value = fmt.Sprintf("%s…", value[:512])
			}
			return &value
		}
		if aok {
			field.Before = clip(a)
		}
		if bok {
			field.After = clip(b)
		}
		changes = append(changes, field)
	}
	sort.Slice(changes, func(i, j int) bool { return changes[i].Field < changes[j].Field })
	return changes
}
