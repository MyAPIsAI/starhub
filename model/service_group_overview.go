package model

import (
	"context"
	"slices"
	"time"
)

type ServiceGroupOverview struct {
	AvailableModels int64 `json:"available_models"`
	BoundKeys       int64 `json:"bound_keys"`
	StatusIncluded  bool  `json:"status_included"`
}

// ReadServiceGroupOverview exposes counts only, without token credentials or account identities.
func ReadServiceGroupOverview(ctx context.Context, catalog *ServiceGroupCatalog) (map[string]ServiceGroupOverview, error) {
	result := map[string]ServiceGroupOverview{}
	definitions := map[string]ServiceGroupConfig{}
	for _, group := range catalog.Groups {
		definitions[group.GroupID] = group
		result[group.GroupID] = ServiceGroupOverview{}
	}
	for group := range catalog.GroupRatios {
		result[group] = ServiceGroupOverview{}
	}
	type count struct {
		GroupID string
		Total   int64
	}
	var counts []count
	// Match the fixed-group fallback used by token authentication.
	groupSQL := `CASE WHEN t."group" = '' THEN COALESCE(NULLIF(u."group", ''), 'default') ELSE t."group" END`
	if err := DB.WithContext(ctx).Table("tokens AS t").Joins("JOIN users u ON u.id = t.user_id").Select(groupSQL + " AS group_id, COUNT(*) AS total").Group(groupSQL).Scan(&counts).Error; err != nil {
		return nil, err
	}
	for _, count := range counts {
		if value, ok := result[count.GroupID]; ok {
			value.BoundKeys = count.Total
			result[count.GroupID] = value
		}
	}
	coverage, err := ListModelCoverage()
	if err != nil {
		return nil, err
	}
	metadata, err := ListModelMeta()
	if err != nil {
		return nil, err
	}
	region, err := ActiveRegionProfile()
	if err != nil {
		return nil, err
	}
	for name, covered := range coverage {
		meta := metadata[name]
		if !region.ModelVisible(name, meta) {
			continue
		}
		for _, group := range covered.Groups {
			value, ok := result[group]
			definition, defined := definitions[group]
			_, configured := catalog.GroupRatios[group]
			if !ok || !configured || (defined && !definition.Enabled) || (meta != nil && len(meta.Groups()) > 0 && !slices.Contains(meta.Groups(), group)) {
				continue
			}
			value.AvailableModels++
			result[group] = value
		}
	}
	_, scope, err := readPublicStatusCatalog(ctx, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	for _, row := range scope {
		if value, ok := result[row.Group]; ok {
			value.StatusIncluded = true
			result[row.Group] = value
		}
	}
	return result, nil
}
