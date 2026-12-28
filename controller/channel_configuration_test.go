package controller

import (
	"fmt"
	"starhub/common"
	"starhub/model"
	"strings"
	"testing"
)

func TestChannelConfigurationRoundTripAndPartialUpdate(t *testing.T) {
	newTestDB(t)
	var created struct {
		ID                 int64                       `json:"id"`
		Category           string                      `json:"category"`
		Vendor             string                      `json:"vendor"`
		SupportedProtocols []string                    `json:"supported_protocols"`
		BillingPolicy      common.ChannelBillingPolicy `json:"billing_policy"`
		ExternalChannelID  string                      `json:"external_channel_id"`
		EndpointCode       string                      `json:"endpoint_code"`
		TrafficPolicy      common.ChannelTrafficPolicy `json:"traffic_policy"`
	}
	response := call(CreateChannel, testRequest{method: "POST", target: "/api/channel", body: `{"name":"configured","key":"fixture-key","models":"gpt-4o","group":"default","category":"cloud","vendor":"Acme","supported_protocols":["OpenAI","Responses"],"billing_policy":{"empty_response":true,"content_filtered":true,"interrupted":true}}`})
	decodeData(t, response, &created)
	stored, err := model.GetChannelByID(created.ID)
	if err != nil || stored.Category != "cloud" || stored.Vendor != "Acme" || !stored.BillingPolicy.Interrupted || !stored.AllowsRequestProtocol("Responses") || stored.AllowsRequestProtocol("Gemini") {
		t.Fatalf("configuration not saved: %+v %v", stored, err)
	}
	decodeData(t, call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"name":"renamed"}`, created.ID)}), &created)
	if !created.BillingPolicy.EmptyResponse || created.Vendor != "Acme" || created.Category != "cloud" {
		t.Fatalf("partial update erased settings: %+v", created)
	}
	decodeData(t, call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"external_channel_id":"9007199254740993123","endpoint_code":"glm-prod","traffic_policy":{"max_concurrency":2,"first_byte_timeout_ms":1000,"total_timeout_ms":5000,"slow_response_threshold_ms":500,"slow_response_consecutive":3,"cooldown_seconds":10}}`, created.ID)}), &created)
	decodeData(t, call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"name":"partial"}`, created.ID)}), &created)
	if created.ExternalChannelID != "9007199254740993123" || created.EndpointCode != "glm-prod" || created.TrafficPolicy.MaxConcurrency != 2 || created.TrafficPolicy.TotalTimeoutMS != 5000 {
		t.Fatalf("advanced settings lost: %+v", created)
	}
	decodeData(t, call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"external_channel_id":"","endpoint_code":"","traffic_policy":{}}`, created.ID)}), &created)
	if created.ExternalChannelID != "" || created.EndpointCode != "" || created.TrafficPolicy != (common.ChannelTrafficPolicy{}) {
		t.Fatal("advanced settings could not be reset", created)
	}
	decodeData(t, call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"vendor":"","category":"","supported_protocols":[],"billing_policy":{"empty_response":false,"content_filtered":false,"interrupted":false}}`, created.ID)}), &created)
	if created.Vendor != "" || created.Category != "" || created.BillingPolicy != (common.ChannelBillingPolicy{}) || len(created.SupportedProtocols) != 0 {
		t.Fatalf("explicit reset failed: %+v", created)
	}
}

func TestChannelTrafficConfigurationRejectsInvalidSettings(t *testing.T) {
	newTestDB(t)
	for _, fragment := range []string{`"external_channel_id":"` + strings.Repeat("x", 129) + `"`, `"endpoint_code":"a\nb"`, `"traffic_policy":{"max_concurrency":-1}`, `"traffic_policy":{"first_byte_timeout_ms":300001}`, `"traffic_policy":{"total_timeout_ms":300001}`, `"traffic_policy":{"slow_response_threshold_ms":-1}`, `"traffic_policy":{"slow_response_consecutive":1.5}`, `"traffic_policy":{"cooldown_seconds":86401}`} {
		r := call(CreateChannel, testRequest{method: "POST", target: "/api/channel", body: `{"name":"invalid","key":"fixture","models":"gpt-4o","group":"default",` + fragment + `}`})
		if r.Code != 400 {
			t.Fatalf("accepted invalid advanced field %s: %d %s", fragment, r.Code, r.Body)
		}
	}
}

func TestChannelConfigurationRejectsInvalidPublicFields(t *testing.T) {
	newTestDB(t)
	for _, fragment := range []string{`"category":"unknown"`, `"vendor":"sk-sensitive"`, `"vendor":"a,b"`, `"vendor":"` + strings.Repeat("x", 65) + `"`, `"supported_protocols":["Other"]`, `"supported_protocols":["OpenAI","OpenAI"]`, `"type":14,"supported_protocols":["Responses"]`} {
		response := call(CreateChannel, testRequest{method: "POST", target: "/api/channel", body: `{"name":"invalid","key":"fixture","models":"gpt-4o","group":"default",` + fragment + `}`})
		if response.Code != 400 {
			t.Fatalf("accepted invalid configuration %s: %d %s", fragment, response.Code, response.Body)
		}
	}
}
