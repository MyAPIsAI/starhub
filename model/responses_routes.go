package model

import (
	"context"
	"slices"

	"gorm.io/gorm"

	"starhub/common"
	"starhub/relay/channel"
)

type ResponsesRoute struct {
	Channel   *Channel `gorm:"-"`
	ChannelID int64
	Policy    ResourceGatewayRoute `gorm:"embedded;embeddedPrefix:policy_"`
	Model     string
	Group     string
	ModelType string
	Tags      string
	Managed   bool
}

// ListResponsesRoutes loads each channel's credential and probe data once, even
// when the channel grants many model and group pairs.
func ListResponsesRoutes(ctx context.Context, name string) ([]ResponsesRoute, error) {
	return listProtocolRoutes(ctx, name, "", true)
}

// ListPlaygroundRoutes checks one model and group without loading channel credentials.
func ListPlaygroundRoutes(ctx context.Context, name, group string) ([]ResponsesRoute, error) {
	return listProtocolRoutes(ctx, name, group, false)
}

func listProtocolRoutes(ctx context.Context, name, group string, includeCredentials bool) ([]ResponsesRoute, error) {
	var routes []ResponsesRoute
	err := readSnapshot(DB.WithContext(ctx), func(tx *gorm.DB) error {
		query := tx.Table("abilities AS a").
			Select(`a.channel_id, a.model, a."group", COALESCE(m.model_type, '') AS model_type, COALESCE(m.tags, '') AS tags,
			CASE WHEN owner.channel_id IS NULL THEN FALSE ELSE TRUE END AS managed,
			COALESCE(r.upstream_model, '') AS policy_upstream_model,
			COALESCE(r.protocols, '') AS policy_protocols, COALESCE(r.capabilities, '') AS policy_capabilities,
			COALESCE(r.context_length, 0) AS policy_context_length, COALESCE(r.group_definition_id, 0) AS policy_group_definition_id`).
			Joins("JOIN channels AS c ON c.id = a.channel_id").
			Joins("LEFT JOIN model_metas AS m ON m.model = a.model").
			Joins("LEFT JOIN resource_gateway_managed_channels AS owner ON owner.channel_id = a.channel_id").
			Joins(`LEFT JOIN resource_gateway_routes AS r ON r.channel_id = a.channel_id AND r.model = a.model AND r."group" = a."group"`).
			Where("a.enabled = ? AND c.status = ? AND c.type IN ?", true, common.ChannelStatusEnabled,
				[]int{channel.ChannelTypeOpenAI, channel.ChannelTypeArk}).
			Where(resourceGatewayAbilityCondition("a"))
		if name != "" {
			query = query.Where("a.model = ?", name)
		}
		if group != "" {
			query = query.Where(`a."group" = ?`, group)
		}
		if err := query.Find(&routes).Error; err != nil {
			return err
		}

		channels := make(map[int64]*Channel)
		var ids []int64
		for _, route := range routes {
			if _, exists := channels[route.ChannelID]; !exists {
				channels[route.ChannelID] = nil
				ids = append(ids, route.ChannelID)
			}
		}
		columns := []string{"id", "type", "model_capabilities"}
		if includeCredentials {
			columns = append(columns, "base_url", "api_version", "key", "multi_key_status", "protocol_probes", "responses_probe_states")
		}
		for batch := range slices.Chunk(ids, 500) {
			var rows []Channel
			err := tx.Select(columns).
				Where("id IN ? AND status = ?", batch, common.ChannelStatusEnabled).Find(&rows).Error
			if err != nil {
				return err
			}
			for i := range rows {
				channels[rows[i].ID] = &rows[i]
			}
		}
		active := routes[:0]
		for _, route := range routes {
			if route.Channel = channels[route.ChannelID]; route.Channel != nil {
				active = append(active, route)
			}
		}
		routes = active
		return nil
	})
	if err != nil {
		return nil, err
	}
	return routes, nil
}

func (r ResponsesRoute) AllowsResponses() bool {
	return !r.Managed || resourceGatewayPolicyForRoute(r.Policy).Allows("/v1/responses", nil, 0, 0)
}

func (r ResponsesRoute) VideoOnlyPublication() bool {
	if !r.Managed {
		return false
	}
	policy := resourceGatewayPolicyForRoute(r.Policy)
	return policy.Allows("/v1/video/generations", nil, 0, 0) &&
		!policy.Allows("/v1/chat/completions", nil, 0, 0) && !policy.Allows("/v1/responses", nil, 0, 0)
}
