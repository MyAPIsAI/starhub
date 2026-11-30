package model

import (
	"context"
	"starhub/common"
	"starhub/relay/channel"
)

func ListNativeGeminiModels(ctx context.Context, group string) ([]string, error) {
	var rows []struct {
		ChannelID int64
		Model     string
	}
	err := DB.WithContext(ctx).Table("abilities AS a").Select("a.channel_id, a.model").
		Joins("JOIN channels c ON c.id = a.channel_id").
		Where("a.\"group\" = ? AND a.enabled = ? AND c.status = ? AND c.type = ?", group, true, common.ChannelStatusEnabled, channel.ChannelTypeGemini).
		Where(resourceGatewayAbilityCondition("a")).Distinct().Order("a.model, a.channel_id").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	names := []string{}
	seen := map[string]bool{}
	for _, row := range rows {
		if seen[row.Model] {
			continue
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
