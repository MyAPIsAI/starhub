package model

import (
	"errors"
	"fmt"
	"strings"

	"starhub/relay/channel"
	"starhub/relay/channel/azure"
)

var ErrChannelConfiguration = errors.New("invalid channel connection")

// NormalizeChannelConnection applies the same rules to manual and imported channels.
func NormalizeChannelConnection(ch *Channel) error {
	if ch.Type != channel.ChannelTypeAzure {
		if ch.APIVersion != "" {
			return fmt.Errorf("%w: api_version requires an Azure channel", ErrChannelConfiguration)
		}
		return nil
	}
	base, err := azure.NormalizeBaseURL(ch.BaseURL)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrChannelConfiguration, err)
	}
	version, err := azure.NormalizeAPIVersion(ch.APIVersion)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrChannelConfiguration, err)
	}
	if strings.TrimSpace(ch.Key) == "" {
		return fmt.Errorf("%w: Azure API key is required", ErrChannelConfiguration)
	}
	if len(SplitList(ch.Models)) == 0 {
		return fmt.Errorf("%w: Azure deployment is required", ErrChannelConfiguration)
	}
	for _, deployment := range SplitList(ch.Models) {
		if err := azure.ValidateDeployment(deployment); err != nil {
			return fmt.Errorf("%w: %v", ErrChannelConfiguration, err)
		}
	}
	ch.BaseURL, ch.APIVersion = base, version
	return nil
}
