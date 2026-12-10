package model

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"starhub/common"
	"starhub/relay/channel"
	"starhub/relay/channel/azure"
)

// ResourceEntryExport mirrors resource's schema 1 managed-catalog export.
// Credentials are transient input; receipts and snapshots never contain them.
type ResourceEntryExport struct {
	Schema      int                    `json:"schema"`
	Revision    int64                  `json:"revision"`
	GeneratedAt time.Time              `json:"generatedAt"`
	KeyErrors   int                    `json:"keyErrors"`
	Channels    []ResourceEntryChannel `json:"channels"`
}

type ResourceEntryChannel struct {
	ID                 int64                   `json:"id"`
	Name               string                  `json:"name"`
	TypeCode           int                     `json:"typeCode"`
	BaseURL            string                  `json:"baseUrl"`
	Enabled            bool                    `json:"enabled"`
	Groups             []string                `json:"groups"`
	KeyMode            string                  `json:"keyMode"`
	Organization       string                  `json:"organization"`
	APIVersion         string                  `json:"apiVersion"`
	Proxy              string                  `json:"proxy"`
	HeaderOverride     string                  `json:"headerOverride"`
	ParamOverride      string                  `json:"paramOverride"`
	EndpointGeneration string                  `json:"endpointGeneration"`
	Keys               []string                `json:"keys"`
	Resources          []ResourceEntryResource `json:"resources"`
}

type ResourceEntryResource struct {
	ModelName        string   `json:"modelName"`
	ModelRef         string   `json:"modelRef"`
	RouteKey         string   `json:"routeKey"`
	UpstreamModel    string   `json:"upstreamModel"`
	Enabled          bool     `json:"enabled"`
	Groups           []string `json:"groups"`
	EndpointTypes    []string `json:"endpointTypes"`
	ContextWindow    int64    `json:"contextWindow"`
	MaxOutputTokens  int64    `json:"maxOutputTokens"`
	RPMLimit         int64    `json:"rpmLimit"`
	TPMLimit         int64    `json:"tpmLimit"`
	ConcurrencyLimit int64    `json:"concurrencyLimit"`
	Generation       string   `json:"generation"`
}

type resourceEntryPlan struct {
	snapshot    ResourceSnapshot
	channels    []Channel
	placements  map[string]ResourcePlacement
	upstreamIDs []int64
	digest      string
}

var resourceEntrySourcePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// ResourceEntryChannelType translates provider identity, never numeric coincidence.
func ResourceEntryChannelType(code int) (int, bool) {
	switch code {
	case 3:
		return channel.ChannelTypeAzure, true
	case 1:
		return channel.ChannelTypeOpenAI, true
	case 14:
		return channel.ChannelTypeClaude, true
	case 24:
		return channel.ChannelTypeGemini, true
	case 25:
		return channel.ChannelTypeMoonshot, true
	case 26:
		return channel.ChannelTypeZhipu, true
	case 43:
		return channel.ChannelTypeDeepSeek, true
	case 45:
		return channel.ChannelTypeArk, true
	default:
		return 0, false
	}
}

func resourceEntrySourceID(source string, id int64) string {
	return "entry:" + source + ":" + strconv.FormatInt(id, 10)
}

func resourceEntryResourceID(source string, id int64, model string) string {
	return fmt.Sprintf("entry-%x", sha256.Sum256([]byte(resourceEntrySourceID(source, id)+"\x00"+model)))
}

func validateEntryGroups(groups []string) bool {
	if groups == nil || len(groups) > 100 {
		return false
	}
	seen := map[string]bool{}
	for _, group := range groups {
		if !resourceText(group, 64, true) || strings.ContainsAny(group, ",\r\n") || seen[group] {
			return false
		}
		seen[group] = true
	}
	return true
}

func entryModel(value string) bool {
	return resourceText(value, 128, true) && concreteResourceModel(value) && !strings.ContainsAny(value, ",\r\n")
}

func entryDefaultBase(code int) string {
	switch code {
	case 1:
		return "https://api.openai.com"
	case 14:
		return "https://api.anthropic.com"
	case 24:
		return "https://generativelanguage.googleapis.com"
	case 25:
		return "https://api.moonshot.cn"
	case 26:
		return "https://open.bigmodel.cn"
	case 43:
		return "https://api.deepseek.com"
	case 45:
		return "https://ark.cn-beijing.volces.com"
	}
	return ""
}

func emptyEntryOverride(value string) bool {
	if value == "" {
		return true
	}
	var object map[string]any
	return json.Unmarshal([]byte(value), &object) == nil && object != nil && len(object) == 0
}

func entryCapabilities(endpoints []string, protocol string, kind int) ([]string, error) {
	if len(endpoints) == 0 {
		return nil, fmt.Errorf("endpointTypes must be explicit")
	}
	seen, caps := map[string]bool{}, map[string]bool{}
	for _, endpoint := range endpoints {
		if seen[endpoint] {
			return nil, fmt.Errorf("duplicate endpoint type")
		}
		seen[endpoint] = true
		capability := ""
		switch endpoint {
		case "openai":
			if protocol == "OpenAI" {
				capability = "text"
			}
		case "anthropic":
			if protocol == "Anthropic" {
				capability = "text"
			}
		case "gemini":
			if protocol == "Gemini" {
				capability = "text"
			}
		case "openai-response":
			if kind == channel.ChannelTypeOpenAI || kind == channel.ChannelTypeArk {
				capability = "responses"
			}
		case "embeddings":
			if kind == channel.ChannelTypeOpenAI || kind == channel.ChannelTypeArk {
				capability = "embedding"
			}
		case "image-generation":
			if kind == channel.ChannelTypeOpenAI || kind == channel.ChannelTypeArk {
				capability = "image"
			}
		case "video-generation":
			if kind == channel.ChannelTypeOpenAI || kind == channel.ChannelTypeArk {
				capability = "video"
			}
		case "jina-rerank":
			if kind == channel.ChannelTypeOpenAI {
				capability = "rerank"
			}
		}
		if capability == "" {
			return nil, fmt.Errorf("endpoint type is unsupported by the target adaptor")
		}
		caps[capability] = true
	}
	result := make([]string, 0, len(caps))
	for cap := range caps {
		result = append(result, cap)
	}
	sort.Strings(result)
	return result, nil
}

func prepareResourceEntry(source string, export ResourceEntryExport, now time.Time) (*resourceEntryPlan, error) {
	invalid := func(field string) error { return fmt.Errorf("%w: %s", ErrInvalidResource, field) }
	if !resourceEntrySourcePattern.MatchString(source) || export.Schema != 1 || export.Revision < 0 || export.Revision >= maxResourceRevision || export.KeyErrors != 0 || export.Channels == nil || len(export.Channels) > 500 || export.GeneratedAt.IsZero() || export.GeneratedAt.After(now.Add(time.Minute)) {
		return nil, invalid("export identity, schema, timestamp, channel count or keyErrors")
	}
	// generatedAt is a response timestamp, not a configuration change.
	canonical := export
	canonical.GeneratedAt = time.Time{}
	encoded, err := json.Marshal(canonical)
	if err != nil || len(encoded) > 8<<20 {
		return nil, invalid("export size")
	}
	plan := &resourceEntryPlan{snapshot: ResourceSnapshot{ID: "entry-" + source + "-" + strconv.FormatInt(export.Revision, 10), Sequence: export.Revision + 1, Source: "catalog-entry:" + source, PublishedAt: export.GeneratedAt.UTC().Format(time.RFC3339Nano), Channels: []ResourceChannel{}, Instances: []ResourceInstance{}}, placements: map[string]ResourcePlacement{}, digest: fmt.Sprintf("%x", sha256.Sum256(encoded))}
	seen := map[int64]bool{}
	for _, input := range export.Channels {
		if input.ID <= 0 || input.ID > maxResourceRevision || seen[input.ID] || !resourceText(input.Name, 128, true) || !validateEntryGroups(input.Groups) || len(strings.Join(input.Groups, ",")) > 256 || !resourceText(input.EndpointGeneration, 128, true) || input.Keys == nil || len(input.Keys) > 200 || input.Resources == nil {
			return nil, invalid("channel identity, groups, generation, keys or resources")
		}
		seen[input.ID] = true
		kind, ok := ResourceEntryChannelType(input.TypeCode)
		if !ok {
			return nil, invalid(fmt.Sprintf("unsupported provider typeCode %d", input.TypeCode))
		}
		if input.Organization != "" || (input.APIVersion != "" && kind != channel.ChannelTypeAzure) || input.Proxy != "" {
			return nil, invalid("organization, apiVersion and proxy are not supported")
		}
		for _, value := range []string{input.HeaderOverride, input.ParamOverride} {
			if !emptyEntryOverride(value) {
				return nil, invalid("organization, apiVersion, proxy, headerOverride and paramOverride are not supported")
			}
		}
		baseURL := input.BaseURL
		if baseURL == "" {
			baseURL = entryDefaultBase(input.TypeCode)
		}
		base, err := url.Parse(baseURL)
		if err != nil || len(baseURL) > 256 || base.Hostname() == "" || (base.Scheme != "http" && base.Scheme != "https") || base.User != nil || base.RawQuery != "" || base.Fragment != "" || strings.TrimSpace(baseURL) != baseURL {
			return nil, invalid("baseUrl must be an explicit HTTP(S) API root")
		}
		mode := KeyModeRandom
		switch input.KeyMode {
		case "random":
		case "polling":
			mode = KeyModeRoundRobin
		default:
			return nil, invalid("keyMode")
		}
		keySeen := map[string]bool{}
		for _, key := range input.Keys {
			if !resourceText(key, 16384, true) || strings.ContainsAny(key, "\r\n") || keySeen[key] {
				return nil, invalid("keys must be unique single-line credentials")
			}
			keySeen[key] = true
		}
		if input.Enabled && len(input.Keys) == 0 {
			return nil, invalid("enabled channel has no usable keys")
		}
		status := common.ChannelStatusManuallyDisabled
		if input.Enabled {
			status = common.ChannelStatusEnabled
		}
		ch := Channel{Name: input.Name, Type: kind, Key: strings.Join(input.Keys, "\n"), KeyMode: mode, BaseURL: baseURL, Group: strings.Join(input.Groups, ","), Status: status, Weight: 1}
		if kind == channel.ChannelTypeAzure {
			normalized, err := azure.NormalizeBaseURL(baseURL)
			if err != nil {
				return nil, invalid(err.Error())
			}
			version, err := azure.NormalizeAPIVersion(input.APIVersion)
			if err != nil {
				return nil, invalid(err.Error())
			}
			ch.BaseURL, ch.APIVersion = normalized, version
		}
		// Resource's DeepSeek profile appends /v1; StarHub's adaptor accepts
		// the complete API prefix and appends only /chat/completions.
		if kind == channel.ChannelTypeDeepSeek {
			ch.BaseURL = strings.TrimRight(baseURL, "/") + "/v1"
		}
		if len(ch.BaseURL) > 256 {
			return nil, invalid("converted baseUrl exceeds 256 bytes")
		}
		sourceID := resourceEntrySourceID(source, input.ID)
		plan.snapshot.Channels = append(plan.snapshot.Channels, ResourceChannel{ID: sourceID, Name: input.Name, Provider: resourceNativeProtocol(kind), Enabled: input.Enabled, EndpointGeneration: input.EndpointGeneration})
		models := map[string]bool{}
		for _, resource := range input.Resources {
			if !entryModel(resource.ModelName) || !entryModel(resource.UpstreamModel) || models[resource.ModelName] || !resourceText(resource.Generation, 128, true) || !validateEntryGroups(resource.Groups) {
				return nil, invalid("resource identity, generation or groups")
			}
			models[resource.ModelName] = true
			identity := resource.ModelRef
			if identity == "" {
				identity = resource.ModelName
			}
			if resource.RouteKey != strconv.FormatInt(input.ID, 10)+":"+identity {
				return nil, invalid("resource routeKey")
			}
			if resource.MaxOutputTokens != 0 || resource.RPMLimit != 0 || resource.TPMLimit != 0 || resource.ConcurrencyLimit != 0 {
				return nil, invalid("maxOutputTokens, rpmLimit, tpmLimit and concurrencyLimit are not supported; limits cannot be discarded")
			}
			if kind == channel.ChannelTypeAzure {
				if err := azure.ValidateDeployment(resource.UpstreamModel); err != nil {
					return nil, invalid(err.Error())
				}
			}
			caps, err := entryCapabilities(resource.EndpointTypes, resourceNativeProtocol(kind), kind)
			if err != nil {
				return nil, invalid(err.Error())
			}
			if (kind == channel.ChannelTypeOpenAI || kind == channel.ChannelTypeArk) && len(caps) == 1 {
				hint := map[string]string{"video": "VideoGeneration", "image": "ImageGeneration", "text": "LLM", "embedding": "Embedding"}[caps[0]]
				if hint != "" {
					if ch.ModelCapabilities == nil {
						ch.ModelCapabilities = map[string]string{}
					}
					ch.ModelCapabilities[resource.ModelName] = hint
				}
			}
			state := "unavailable"
			if input.Enabled && resource.Enabled {
				state = "available"
			}
			id := resourceEntryResourceID(source, input.ID, resource.ModelName)
			plan.snapshot.Instances = append(plan.snapshot.Instances, ResourceInstance{ID: id, ChannelID: sourceID, CanonicalModel: resource.ModelName, UpstreamModel: resource.UpstreamModel, Protocols: []string{resourceNativeProtocol(kind)}, Capabilities: caps, ContextLength: resource.ContextWindow, Status: state, Generation: resource.Generation, AllowedGroups: &resource.Groups})
			name := resource.ModelName
			plan.placements[id] = ResourcePlacement{ModelID: &name, GroupIDs: resource.Groups, Enabled: false}
			ch.Models += resource.ModelName + ","
		}
		ch.Models = strings.TrimSuffix(ch.Models, ",")
		plan.channels = append(plan.channels, ch)
		plan.upstreamIDs = append(plan.upstreamIDs, input.ID)
	}
	if err := validateResourceSnapshot(plan.snapshot); err != nil {
		return nil, err
	}
	if encoded, _ := json.Marshal(plan.snapshot); len(encoded) > 1<<20 {
		return nil, invalid("converted inventory exceeds 1 MiB")
	}
	return plan, nil
}
