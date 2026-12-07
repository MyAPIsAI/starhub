package model

import (
	"context"
	"encoding/json"
	"net/url"
	"strconv"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type ModelIdentitySource struct {
	ChannelID     int64  `json:"channel_id,omitempty"`
	ResourceID    string `json:"resource_id,omitempty"`
	UpstreamModel string `json:"upstream_model"`
	Provider      string `json:"provider"`
	Region        string `json:"region"`
	Version       string `json:"version"`
	Method        string `json:"method"`
}

func ResolveOfficialModelSources(ctx context.Context, name string, data *OfficialModelData, manual bool) ([]ModelIdentitySource, error) {
	var sources []ModelIdentitySource
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		sources, err = officialModelSourcesTx(tx, name, data, manual)
		return err
	})
	return sources, err
}

func officialModelSourcesTx(tx *gorm.DB, name string, data *OfficialModelData, manual bool) ([]ModelIdentitySource, error) {
	if manual {
		return []ModelIdentitySource{{UpstreamModel: data.ID, Provider: data.Provider, Region: data.Region, Version: data.Version, Method: "administrator_binding"}}, nil
	}
	var channels []Channel
	if err := tx.Select("id", "type", "models", "base_url").Order("id").Find(&channels).Error; err != nil {
		return nil, err
	}
	var routes []ResourceGatewayRoute
	if err := tx.Where("model = ?", name).Order("channel_id").Order(clause.OrderByColumn{Column: clause.Column{Name: "group"}}).Find(&routes).Error; err != nil {
		return nil, err
	}
	var managed []ResourceGatewayManagedChannel
	if err := tx.Find(&managed).Error; err != nil {
		return nil, err
	}
	managedIDs := map[int64]bool{}
	for _, row := range managed {
		managedIDs[row.ChannelID] = true
	}
	var catalog ResourceCatalogRecord
	if err := tx.First(&catalog, 1).Error; err != nil {
		return nil, err
	}
	var snapshot ResourceSnapshot
	if catalog.Snapshot != "" {
		if err := json.Unmarshal([]byte(catalog.Snapshot), &snapshot); err != nil {
			return nil, err
		}
	}
	instances := map[string]ResourceInstance{}
	providers := map[string]string{}
	var placementRows []ResourcePlacementRecord
	if err := tx.Find(&placementRows).Error; err != nil {
		return nil, err
	}
	placements := map[string]ResourcePlacementRecord{}
	for _, row := range placementRows {
		placements[row.ResourceID] = row
	}
	for _, row := range snapshot.Instances {
		instances[row.ID] = row
	}
	for _, row := range snapshot.Channels {
		providers[row.ID] = strings.ToLower(row.Provider)
	}
	var sources []ModelIdentitySource
	seen := map[string]bool{}
	for _, ch := range channels {
		if managedIDs[ch.ID] {
			continue
		}
		matched := false
		for _, id := range SplitList(ch.Models) {
			if id == name {
				matched = true
				break
			}
		}
		if !matched {
			continue
		}
		identityMatches := name == data.ID
		for _, alias := range data.Aliases {
			identityMatches = identityMatches || name == alias
		}
		if !identityMatches {
			return nil, nil
		}
		u, err := url.Parse(ch.BaseURL)
		if err != nil || u.Scheme != "https" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Port() != "" && u.Port() != "443" {
			return nil, nil
		}
		provider := ""
		switch u.Hostname() {
		case "api.deepseek.com":
			if u.Path == "" || u.Path == "/" || strings.TrimSuffix(u.Path, "/") == "/v1" {
				provider = "deepseek"
			}
		case "api.z.ai":
			if strings.TrimSuffix(u.Path, "/") == "/api/paas/v4" {
				provider = "zai"
			}
		case "api.moonshot.ai":
			if strings.TrimSuffix(u.Path, "/") == "/v1" {
				provider = "kimi"
			}
		}
		if provider != data.Provider || data.Region != "global" {
			return nil, nil
		}
		sources = append(sources, ModelIdentitySource{ChannelID: ch.ID, UpstreamModel: name, Provider: provider, Region: "global", Version: data.Version, Method: "official_endpoint"})
	}
	for _, route := range routes {
		if !managedIDs[route.ChannelID] {
			return nil, nil
		}
		var refs []ResourcePublicationSource
		if err := json.Unmarshal([]byte(route.Sources), &refs); err != nil {
			return nil, nil
		}
		if len(refs) == 0 {
			return nil, nil
		}
		for _, ref := range refs {
			instance, ok := instances[ref.ResourceID]
			canonical := instance.CanonicalModel
			if placement, found := placements[ref.ResourceID]; found {
				if !placement.Enabled {
					return nil, nil
				}
				if placement.ModelID != nil {
					canonical = *placement.ModelID
				}
			}
			provider := providers[instance.ChannelID]
			if provider == "z.ai" {
				provider = "zai"
			}
			if provider == "moonshot" {
				provider = "kimi"
			}
			identityMatches := instance.UpstreamModel == data.ID
			for _, alias := range data.Aliases {
				identityMatches = identityMatches || alias == instance.UpstreamModel
			}
			if !ok || canonical != name || ref.SourceChannelID != instance.ChannelID || provider != data.Provider || instance.Region != data.Region || instance.Region != "global" || !identityMatches || route.UpstreamModel != instance.UpstreamModel || ref.SnapshotID != snapshot.ID || ref.Sequence != strconv.FormatInt(snapshot.Sequence, 10) {
				return nil, nil
			}
			key := ref.ResourceID + "/" + strconv.FormatInt(route.ChannelID, 10)
			if seen[key] {
				continue
			}
			seen[key] = true
			sources = append(sources, ModelIdentitySource{ChannelID: route.ChannelID, ResourceID: ref.ResourceID, UpstreamModel: instance.UpstreamModel, Provider: provider, Region: instance.Region, Version: data.Version, Method: "published_resource"})
		}
	}
	return sources, nil
}
