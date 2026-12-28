package model

import (
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

var ChannelCategories = []string{"", "official", "cloud", "self_hosted", "reseller"}
var ChannelRequestProtocols = []string{"OpenAI", "Responses", "Anthropic", "Gemini"}

func normalizeChannelPresentation(ch *Channel) error {
	ch.ExternalChannelID, ch.EndpointCode = strings.TrimSpace(ch.ExternalChannelID), strings.TrimSpace(ch.EndpointCode)
	for _, value := range []string{ch.ExternalChannelID, ch.EndpointCode} {
		if utf8.RuneCountInString(value) > 128 || strings.ContainsFunc(value, unicode.IsControl) {
			return fmt.Errorf("%w: channel references must contain at most 128 characters without control characters", ErrChannelConfiguration)
		}
	}
	if err := ch.TrafficPolicy.Validate(); err != nil {
		return fmt.Errorf("%w: %v", ErrChannelConfiguration, err)
	}
	if !slices.Contains(ChannelCategories, ch.Category) {
		return fmt.Errorf("%w: unsupported channel category", ErrChannelConfiguration)
	}
	ch.Vendor = strings.TrimSpace(ch.Vendor)
	if utf8.RuneCountInString(ch.Vendor) > 64 || strings.Contains(ch.Vendor, ",") || strings.ContainsFunc(ch.Vendor, unicode.IsControl) || strings.HasPrefix(strings.ToLower(ch.Vendor), "sk-") || strings.Contains(strings.ToLower(ch.Vendor), "bearer ") {
		return fmt.Errorf("%w: vendor must be a public name of at most 64 characters", ErrChannelConfiguration)
	}
	if len(ch.SupportedProtocols) > len(ChannelRequestProtocols) {
		return fmt.Errorf("%w: too many request protocols", ErrChannelConfiguration)
	}
	seen := map[string]bool{}
	for _, protocol := range ch.SupportedProtocols {
		if ch.Type == 61 && protocol != "OpenAI" {
			return fmt.Errorf("%w: task plugins use OpenAI task endpoints", ErrChannelConfiguration)
		}
		if !slices.Contains(ChannelRequestProtocols, protocol) || seen[protocol] {
			return fmt.Errorf("%w: invalid or duplicate request protocol", ErrChannelConfiguration)
		}
		if protocol == "Responses" && ch.Type != 1 && ch.Type != 3 {
			return fmt.Errorf("%w: Responses requires an OpenAI or Azure adapter", ErrChannelConfiguration)
		}
		seen[protocol] = true
	}
	return nil
}

// Empty lists retain legacy adapter behavior; explicit lists restrict client formats.
func (ch *Channel) AllowsRequestProtocol(protocol string) bool {
	return len(ch.SupportedProtocols) == 0 || slices.Contains(ch.SupportedProtocols, protocol)
}
