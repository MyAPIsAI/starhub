package model

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"starhub/setting"
)

var ErrStatusGroupUnavailable = errors.New("status group is unavailable")

const StatusGroupMinSamples = 5

type StatusGroup struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type StatusGroupScope struct {
	Group      string        `json:"group"`
	Kind       string        `json:"kind"`
	Groups     []StatusGroup `json:"groups"`
	MinSamples int           `json:"min_samples"`
	since      int64
}

// ReadGroupStatusOverview treats the viewer and role as server-verified inputs.
func ReadGroupStatusOverview(ctx context.Context, group string, userID int64, internal bool) (*PublicStatusOverview, error) {
	catalog, err := ReadServiceGroupCatalog(ctx)
	if err != nil {
		return nil, err
	}
	scope := &StatusGroupScope{Kind: "public", Groups: []StatusGroup{}, MinSamples: StatusGroupMinSamples}
	if internal {
		scope.Kind, scope.MinSamples = "internal", 1
	} else if userID > 0 {
		scope.Kind = "account"
	}
	configs := make(map[string]ServiceGroupConfig, len(catalog.Groups))
	ids := make([]string, 0, len(catalog.GroupRatios))
	for _, row := range catalog.Groups {
		configs[row.GroupID] = row
	}
	for id := range catalog.GroupRatios {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	access, err := ServiceGroupAccess(ctx, ids, userID)
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		row := configs[id]
		if !setting.ContainsGroupRatio(id) {
			continue
		}
		switch {
		case internal:
		case userID > 0 && access[id]:
		case userID == 0 && access[id] && row.Visibility == "common" && row.StatusPublic != nil && *row.StatusPublic:
		default:
			continue
		}
		name := strings.TrimSpace(row.Name)
		if name == "" {
			name = id
		}
		scope.Groups = append(scope.Groups, StatusGroup{id, name})
	}
	if group == "" && len(scope.Groups) > 0 {
		group = scope.Groups[0].ID
	}
	if group != "" {
		found := false
		for _, item := range scope.Groups {
			found = found || item.ID == group
		}
		if !found {
			return nil, ErrStatusGroupUnavailable
		}
	}
	scope.Group, scope.since = group, configs[group].CreatedAt
	view, resources, err := readStatusCatalog(ctx, time.Now(), &scope.Group)
	if err != nil {
		return nil, err
	}
	view.Scope = scope
	if err := populatePublicStatusMetrics(ctx, view, resources); err != nil {
		return nil, err
	}
	return view, nil
}

func suppressSparseStatusMetric(metric PublicStatusMetric, minimum int) PublicStatusMetric {
	if metric.TotalRequests < int64(minimum) {
		metric = PublicStatusMetric{TimingScope: "unknown", InsufficientData: true, CancelledCount: metric.CancelledCount}
	}
	if metric.CancelledCount < int64(minimum) {
		metric.CancelledCount = 0
	}
	if metric.FirstContentSamples < int64(minimum) {
		metric.FirstContentP95MS, metric.FirstContentSamples = nil, 0
	}
	return metric
}
