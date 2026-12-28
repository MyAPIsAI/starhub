package controller

import "strings"

type plazaChannelVendor struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func channelVendorID(name string) string {
	switch id := strings.ToLower(strings.TrimSpace(name)); id {
	case "openai", "anthropic", "google", "deepseek", "zhipu", "moonshot":
		return id
	case "bytedance", "byte dance", "字节跳动", "豆包", "doubao":
		return "bytedance"
	default:
		return "channel:" + id
	}
}
