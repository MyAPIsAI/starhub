package controller

import (
	"net/http"
	"starhub/common"
	"starhub/model"
)

func ChannelConfiguration(w http.ResponseWriter, r *http.Request) {
	common.ApiSuccess(w, map[string]any{"schema": "channel_configuration_v1", "traffic_schema": "channel_traffic_v1", "categories": model.ChannelCategories, "request_protocols": model.ChannelRequestProtocols, "billing_policies": []string{"empty_response", "content_filtered", "interrupted"}, "async_disconnect_exempt": false})
}
