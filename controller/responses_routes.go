package controller

import (
	"context"

	"starhub/model"
	"starhub/service"
)

type responsesRouteKey struct {
	model string
	group string
}

func readResponsesRoutes(ctx context.Context, name string) (map[responsesRouteKey]map[int64]bool, error) {
	candidates, err := model.ListResponsesRoutes(ctx, name)
	if err != nil {
		return nil, err
	}
	routes := make(map[responsesRouteKey]map[int64]bool)
	for _, candidate := range candidates {
		ch := &candidate.Channel
		ch.RuntimeModel = candidate.Policy.UpstreamModel
		meta := &model.ModelMeta{ModelType: candidate.ModelType, Tags: candidate.Tags}
		if !candidate.AllowsResponses() || !service.ChannelAllowsResponses(ch, candidate.Model, meta) {
			continue
		}
		key := responsesRouteKey{model: candidate.Model, group: candidate.Group}
		if routes[key] == nil {
			routes[key] = make(map[int64]bool)
		}
		routes[key][ch.ID] = true
	}
	return routes, nil
}
