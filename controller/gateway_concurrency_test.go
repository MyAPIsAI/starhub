package controller

import (
	"encoding/json"
	"testing"

	"starhub/common"
	"starhub/config"
	"starhub/middleware"
	"starhub/model"
)

func TestGatewayConcurrencyRequiresRootAndReportsAppliedVersion(t *testing.T) {
	newTestDB(t)
	t.Cleanup(func() { middleware.ConfigureConcurrency(50, 0) })
	for _, role := range []int{common.RoleUser, common.RoleAdmin} {
		response := call(GetGatewayOptions, testRequest{target: "/api/option/gateway", role: role, userID: 1})
		if response.Code != 403 {
			t.Fatal("non-root read gateway policy", role, response.Code)
		}
	}
	state, err := model.ReadGatewayOptions(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	for i := range state.Options {
		if state.Options[i].Key == config.OptionAccountConcurrencyLimit {
			state.Options[i].Value = "65"
		}
	}
	body, _ := json.Marshal(map[string]any{"expected_version": state.Version, "options": state.Options})
	for _, role := range []int{common.RoleUser, common.RoleAdmin} {
		response := call(UpdateGatewayOptions, testRequest{target: "/api/option/gateway", method: "PUT", role: role, userID: 1, body: string(body)})
		if response.Code != 403 {
			t.Fatal("non-root changed gateway policy", role, response.Code)
		}
	}
	response := call(UpdateGatewayOptions, testRequest{target: "/api/option/gateway", method: "PUT", role: common.RoleRoot, userID: 1, body: string(body)})
	var applied struct {
		Version int64 `json:"version"`
		Applied bool  `json:"applied"`
	}
	decodeData(t, response, &applied)
	if !applied.Applied || middleware.GetMaxConcurrent() != 65 || model.LoadedOptionVersion() != applied.Version {
		t.Fatal("save did not load concurrency", response.Body.String())
	}
	response = call(UpdateGatewayOptions, testRequest{target: "/api/option/gateway", method: "PUT", role: common.RoleRoot, userID: 1, body: string(body)})
	if response.Code != 409 {
		t.Fatal("stale save accepted", response.Code)
	}
}
