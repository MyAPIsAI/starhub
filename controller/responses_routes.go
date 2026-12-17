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

type responsesRouteCoverage struct {
	channels    map[int64]bool
	unverified  bool
	unsupported bool
}

func (coverage responsesRouteCoverage) status() string {
	switch {
	case len(coverage.channels) > 0:
		return ""
	case coverage.unverified:
		return "unverified"
	case coverage.unsupported:
		return "unsupported"
	default:
		return ""
	}
}

func readResponsesRoutes(ctx context.Context, name string, confirmedOnly bool) (map[responsesRouteKey]responsesRouteCoverage, error) {
	candidates, err := model.ListResponsesRoutes(ctx, name)
	if err != nil {
		return nil, err
	}
	return responsesCoverage(candidates, confirmedOnly), nil
}

func responsesCoverage(candidates []model.ResponsesRoute, confirmedOnly bool) map[responsesRouteKey]responsesRouteCoverage {
	routes := make(map[responsesRouteKey]responsesRouteCoverage)
	for _, candidate := range candidates {
		ch := *candidate.Channel
		ch.RuntimeModel = candidate.Policy.UpstreamModel
		meta := &model.ModelMeta{ModelType: candidate.ModelType, Tags: candidate.Tags}
		if !candidate.AllowsResponses() || !service.ChannelAllowsResponses(&ch, candidate.Model, meta) {
			continue
		}
		credentials := service.ResponsesCredentials(&ch, candidate.Model, confirmedOnly, candidate.Managed)
		key := responsesRouteKey{model: candidate.Model, group: candidate.Group}
		coverage := routes[key]
		if len(credentials.Eligible) > 0 {
			if coverage.channels == nil {
				coverage.channels = make(map[int64]bool)
			}
			coverage.channels[ch.ID] = true
		}
		coverage.unverified = coverage.unverified || credentials.Unverified
		coverage.unsupported = coverage.unsupported || credentials.Unsupported
		routes[key] = coverage
	}
	return routes
}
