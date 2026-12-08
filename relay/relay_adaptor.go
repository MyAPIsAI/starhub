package relay

import (
	"fmt"

	"starhub/relay/channel"
	"starhub/relay/channel/ark"
	"starhub/relay/channel/aws"
	"starhub/relay/channel/azure"
	"starhub/relay/channel/claude"
	"starhub/relay/channel/compatible"
	"starhub/relay/channel/gemini"
	"starhub/relay/channel/openai"
	"starhub/relay/channel/vertex"
)

// GetChatAdaptor resolves the chat adaptor of a channel type. Adding a
// provider means adding one case here (P3.1: the registry is the only
// place provider packages are wired together).
func GetChatAdaptor(channelType int, options ...channel.ConnectionOptions) (channel.ChatAdaptor, error) {
	if adaptor, ok := compatible.ForType(channelType); ok {
		return adaptor, nil
	}
	switch channelType {
	case channel.ChannelTypeAzure:
		version := ""
		if len(options) > 0 {
			version = options[0].APIVersion
		}
		return azure.New(version)
	case channel.ChannelTypeOpenAI:
		return openai.New(), nil
	case channel.ChannelTypeArk:
		return ark.Adaptor{}, nil
	case channel.ChannelTypeClaude:
		return claude.New(), nil
	case channel.ChannelTypeGemini:
		return gemini.New(), nil
	case channel.ChannelTypeVertex:
		return vertex.New(), nil
	case channel.ChannelTypeAWS:
		return aws.New(), nil
	default:
		return nil, fmt.Errorf("unsupported channel type: %d", channelType)
	}
}

// ModeEndpoint resolves the endpoint of a non-chat relay mode. The native
// ModeURL wins when the provider speaks the OpenAI wire format; otherwise a
// ModeConverter (Gemini embeddings / Imagen) builds the model-aware URL.
func ModeEndpoint(adaptor channel.ChatAdaptor, baseURL, model string, mode channel.RelayMode) (string, error) {
	if adaptor == nil {
		return "", fmt.Errorf("channel has no chat adaptor")
	}
	if url, err := adaptor.ModeURL(baseURL, mode); err == nil {
		return url, nil
	}
	if conv, ok := adaptor.(channel.ModeConverter); ok {
		return conv.ModeURLForModel(baseURL, model, mode)
	}
	return "", channel.ErrUnsupportedMode
}

// GetTaskAdaptor resolves the async-task adaptor of a channel type (P3.3).
func GetTaskAdaptor(channelType int) (channel.TaskAdaptor, error) {
	switch channelType {
	case channel.ChannelTypeArk:
		return ark.VideoTaskAdaptor{}, nil
	case channel.ChannelTypeOpenAI:
		return openai.VideoTaskAdaptor{}, nil
	default:
		return nil, fmt.Errorf("channel type %d has no task platform support", channelType)
	}
}

// ChannelTypeName returns the human-readable name of a channel type.
func ChannelTypeName(channelType int) string {
	if adaptor, ok := compatible.ForType(channelType); ok {
		return adaptor.Name()
	}
	switch channelType {
	case channel.ChannelTypeAzure:
		return "azure"
	case channel.ChannelTypeOpenAI:
		return "openai"
	case channel.ChannelTypeArk:
		return "ark"
	case channel.ChannelTypeClaude:
		return "claude"
	case channel.ChannelTypeGemini:
		return "gemini"
	case channel.ChannelTypeVertex:
		return "vertex"
	case channel.ChannelTypeAWS:
		return "aws"
	case channel.ChannelTypeTaskPlugin:
		return "task-plugin"
	default:
		return fmt.Sprintf("unknown(%d)", channelType)
	}
}

// SupportedChannelTypes lists every channel type the gateway can route to,
// for channel API validation and documentation surfaces.
func SupportedChannelTypes() map[int]string {
	return map[int]string{
		channel.ChannelTypeAzure:      ChannelTypeName(channel.ChannelTypeAzure),
		channel.ChannelTypeArk:        ChannelTypeName(channel.ChannelTypeArk),
		channel.ChannelTypeTaskPlugin: ChannelTypeName(channel.ChannelTypeTaskPlugin),
		channel.ChannelTypeOpenAI:     ChannelTypeName(channel.ChannelTypeOpenAI),
		channel.ChannelTypeClaude:     ChannelTypeName(channel.ChannelTypeClaude),
		channel.ChannelTypeGemini:     ChannelTypeName(channel.ChannelTypeGemini),
		channel.ChannelTypeVertex:     ChannelTypeName(channel.ChannelTypeVertex),
		channel.ChannelTypeAWS:        ChannelTypeName(channel.ChannelTypeAWS),
		channel.ChannelTypeZhipu:      ChannelTypeName(channel.ChannelTypeZhipu),
		channel.ChannelTypeMoonshot:   ChannelTypeName(channel.ChannelTypeMoonshot),
		channel.ChannelTypeDeepSeek:   ChannelTypeName(channel.ChannelTypeDeepSeek),
	}
}
