package controller

import (
	"fmt"
	"testing"

	"starhub/common"
)

func TestAzureChannelVersionAPI(t *testing.T) {
	newTestDB(t)
	response := call(CreateChannel, testRequest{method: "POST", target: "/api/channel", body: `{"name":"Azure","type":3,"base_url":"https://example.invalid/openai/","key":"fixture-key","models":"prod-chat","api_version":"2024-10-21"}`, userID: 1, role: common.RoleAdmin})
	var created struct {
		ID         int64  `json:"id"`
		Type       int    `json:"type"`
		APIVersion string `json:"api_version"`
	}
	decodeData(t, response, &created)
	if created.Type != 3 || created.APIVersion != "2024-10-21" {
		t.Fatalf("wrong create response: %s", response.Body.String())
	}
	response = call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"name":"renamed"}`, created.ID), userID: 1, role: common.RoleAdmin})
	decodeData(t, response, &created)
	if created.APIVersion != "2024-10-21" {
		t.Fatal("old client cleared API version")
	}
	response = call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"api_version":"2024-10-21&injected=true"}`, created.ID), userID: 1, role: common.RoleAdmin})
	if response.Code != 400 {
		t.Fatalf("invalid version: %d %s", response.Code, response.Body.String())
	}
	response = call(UpdateChannel, testRequest{method: "PUT", target: "/api/channel", body: fmt.Sprintf(`{"id":%d,"type":1}`, created.ID), userID: 1, role: common.RoleAdmin})
	decodeData(t, response, &created)
	if created.APIVersion != "" {
		t.Fatal("provider change retained Azure version")
	}
}
