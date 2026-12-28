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
	decodeData(t, call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"vendor":"","category":"","supported_protocols":[],"billing_policy":{"empty_response":false,"content_filtered":false,"interrupted":false}}`, created.ID)}), &created)
	if created.Vendor != "" || created.Category != "" || created.BillingPolicy != (common.ChannelBillingPolicy{}) || len(created.SupportedProtocols) != 0 {
		t.Fatalf("explicit reset failed: %+v", created)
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
