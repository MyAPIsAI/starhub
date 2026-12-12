package model

import (
	"context"

	"starhub/common"
	"starhub/relay/channel"
)

type ResponsesRoute struct {
	Channel   Channel              `gorm:"embedded"`
	Policy    ResourceGatewayRoute `gorm:"embedded;embeddedPrefix:policy_"`
	Model     string
	Group     string
	ModelType string
	Tags      string
	Managed   bool
}

// ListResponsesRoutes reads the current enabled channel and resource grants in one query.
func ListResponsesRoutes(ctx context.Context, name string) ([]ResponsesRoute, error) {
	query := DB.WithContext(ctx).Table("abilities AS a").
		Select(`c.id, c.type, c.base_url, c.api_version, c.key, c.multi_key_status, c.model_capabilities, c.protocol_probes, c.responses_probe_states,
			a.model, a."group", COALESCE(m.model_type, '') AS model_type, COALESCE(m.tags, '') AS tags,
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
	var routes []ResponsesRoute
	if err := query.Find(&routes).Error; err != nil {
		return nil, err
	}
	return routes, nil
}

func (r ResponsesRoute) AllowsResponses() bool {
	return !r.Managed || resourceGatewayPolicyForRoute(r.Policy).Allows("/v1/responses", nil, 0, 0)
}
