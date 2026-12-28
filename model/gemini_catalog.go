package model

import (
	"context"
	"starhub/common"
	"starhub/relay/channel"
)

// chatCapableChannelTypes lists every channel type whose chat adaptor can
// serve a native Gemini request: the Gemini transports natively (25, 42)
// and every other chat protocol through the IR conversion matrix (P3.2).
// Task platforms have no chat adaptor and stay out.
var chatCapableChannelTypes = []int{
	channel.ChannelTypeAzure,
	channel.ChannelTypeOpenAI,
	channel.ChannelTypeClaude,
	channel.ChannelTypeAWS,
	channel.ChannelTypeMoonshot,
	channel.ChannelTypeGemini,
	channel.ChannelTypeZhipu,
	channel.ChannelTypeArk,
	channel.ChannelTypeVertex,
	channel.ChannelTypeDeepSeek,
}

func ListNativeGeminiModels(ctx context.Context, group string) ([]string, error) {
	var rows []struct {
		ChannelID      int64
		Model          string
		LocalResources bool
	}
	err := DB.WithContext(ctx).Table("abilities AS a").Select("a.channel_id, a.model, c.local_resources").
		Joins("JOIN channels c ON c.id = a.channel_id").
		Where("a.\"group\" = ? AND a.enabled = ? AND c.status = ? AND c.type IN ?", group, true, common.ChannelStatusEnabled, chatCapableChannelTypes).
		Where(resourceGatewayAbilityCondition("a")).Distinct().Order("a.model, a.channel_id").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	names := []string{}
	seen := map[string]bool{}
	local := map[int64][]ChannelResource{}
	for _, row := range rows {
		if seen[row.Model] {
			continue
		}
		if row.LocalResources {
			if _, cached := local[row.ChannelID]; !cached {
				ch, err := GetChannelByID(row.ChannelID)
				if err != nil {
					return nil, err
				}
				states, err := ReadChannelResourceStates([]Channel{*ch})
				if err != nil {
					return nil, err
				}
				local[row.ChannelID] = states[ch.ID].Resources
			}
			allowed := false
			for _, resource := range local[row.ChannelID] {
				if resource.Model == row.Model {
					for _, protocol := range resource.ProtocolsByGroup[group] {
						allowed = allowed || protocol == "Gemini"
					}
				}
			}
			if !allowed {
				continue
			}
		}
		policy, managed, err := ReadResourceGatewayPolicy(ctx, row.ChannelID, group, row.Model)
		if err != nil {
			return nil, err
		}
		if managed && !policy.Allows("/v1beta/models", []string{"text", "gemini"}, 0, 0) {
			continue
		}
		seen[row.Model] = true
		names = append(names, row.Model)
	}
	return names, nil
}
