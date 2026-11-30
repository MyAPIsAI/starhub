package model

import (
	"context"
	"encoding/json"
	"errors"

	"gorm.io/gorm"

	"starhub/common"
)

const ResourceGatewayTextProfile = "openai_text_exact_v1"

// ResourceGatewayPolicy is immutable and only applies to a managed exact pair.
type ResourceGatewayPolicy struct {
	origin             *PublicationOrigin
	contextLength      int64
	code               bool
	advanced           bool
	upstream, protocol string
	capabilities       []string
}

type PublicationOrigin struct {
	PublicationID   int64                       `json:"publication_id"`
	SourceChannelID string                      `json:"source_channel_id"`
	Sources         []ResourcePublicationSource `json:"sources"`
}

func (policy *ResourceGatewayPolicy) Origin() *PublicationOrigin {
	if policy == nil || policy.origin == nil {
		return nil
	}
	copy := *policy.origin
	copy.Sources = append([]ResourcePublicationSource{}, policy.origin.Sources...)
	return &copy
}

func resourceGatewayPolicyForRoute(route ResourceGatewayRoute) *ResourceGatewayPolicy {
	if route.ContextLength < 0 || route.ContextLength > maxResourceRevision || route.GroupDefinitionID < 0 {
		return nil
	}
	if route.UpstreamModel != "" {
		return resourceAdvancedRoute(route)
	}
	switch route.Capabilities {
	case `["text"]`:
		return &ResourceGatewayPolicy{contextLength: route.ContextLength}
	case `["code"]`, `["code","text"]`:
		return &ResourceGatewayPolicy{contextLength: route.ContextLength, code: true}
	default:
		return nil
	}
}

func (policy *ResourceGatewayPolicy) Allows(path string, capabilities []string, input, output int64) bool {
	if policy == nil || input < 0 || output < 0 || input > maxResourceRevision || output > maxResourceRevision {
		return false
	}
	if policy.contextLength > 0 && (input > policy.contextLength || output > policy.contextLength-input) {
		return false
	}
	if policy.advanced {
		return policy.allowsAdvanced(path, capabilities)
	}
	if path != "/v1/chat/completions" && path != "/v1/messages" {
		return false
	}
	for _, capability := range capabilities {
		if capability != "text" && (capability != "code" || !policy.code) {
			return false
		}
	}
	return true
}

// Unknown or inactive managed policies deny access; missing unmanaged ownership
// leaves legacy channels unchanged. All policy reads share one database snapshot.
func ReadResourceGatewayPolicy(ctx context.Context, channelID int64, group, model string) (*ResourceGatewayPolicy, bool, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	var policy *ResourceGatewayPolicy
	managed := false
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var owner ResourceGatewayManagedChannel
		err := tx.First(&owner, "channel_id = ?", channelID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		managed = true
		if !owner.Active || !validResourceProfile(owner.Profile) {
			return nil
		}
		var ch Channel
		if err := tx.Select("id", "type", "status").First(&ch, "id = ?", channelID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		if resourceNativeProtocol(ch.Type) == "" || ch.Status != common.ChannelStatusEnabled {
			return nil
		}
		var disabled int64
		if err := tx.Model(&ChannelResourceDisable{}).Where("channel_id = ? AND model = ?", channelID, model).Count(&disabled).Error; err != nil {
			return err
		}
		if disabled > 0 {
			return nil
		}
		var route ResourceGatewayRoute
		if err := tx.Where("channel_id = ? AND model = ? AND \"group\" = ?", channelID, model, group).Where(resourceGatewayGroupCondition("resource_gateway_routes")).First(&route).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		if owner.Profile == ResourceGatewayTextProfile && (ch.Type != common.DefaultChannelType || route.UpstreamModel != "") {
			return nil
		}
		if owner.Profile == ResourceGatewayAdvancedProfile && (route.UpstreamModel == "" || route.Protocols != `["`+resourceNativeProtocol(ch.Type)+`"]`) {
			return nil
		}
		policy = resourceGatewayPolicyForRoute(route)
		if policy != nil {
			origin := &PublicationOrigin{PublicationID: owner.PublicationID, SourceChannelID: owner.SourceChannelID}
			_ = json.Unmarshal([]byte(route.Sources), &origin.Sources)
			policy.origin = origin
		}
		return nil
	})
	return policy, managed, err
}
