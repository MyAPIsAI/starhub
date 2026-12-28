package controller

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"starhub/common"
	"starhub/model"
	"starhub/relay/channel"
)

func TestLocalResourceAliasRoutesAndRecordsStableIdentity(t *testing.T) {
	newTestDB(t)
	sent := make(chan string, 1)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Model string `json:"model"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		sent <- body.Model
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, channelPolicyTestWire(false, false, "output"))
	}))
	defer provider.Close()
	ch := responsesTestChannel(t, provider.URL, channel.ChannelTypeOpenAI)
	catalog, err := model.ReadLocalResourceCatalog(t.Context(), ch.ID)
	if err != nil {
		t.Fatal(err)
	}
	priority := ch.Priority + 1
	result, err := model.SaveLocalResource(t.Context(), ch.ID, catalog.ConfigurationRevision, model.LocalResourceInstance{Model: "gpt-4o", UpstreamModel: "provider-alias", Protocol: "OpenAI", Priority: &priority, Enabled: true}, false, false)
	if err != nil {
		t.Fatal(err)
	}
	user := newUser(t, "local-alias", common.RoleUser, 10000000)
	token := mustToken(t, user.ID, 1000000)
	response := channelTrafficRequest(t, token.PlaintextKey())
	if response.Code != http.StatusOK {
		t.Fatalf("alias dispatch failed: %d %s", response.Code, response.Body)
	}
	if name := <-sent; name != "provider-alias" {
		t.Fatalf("provider received %q", name)
	}
	var entry model.Log
	if err := model.DB.Where("user_id = ?", user.ID).Last(&entry).Error; err != nil || entry.Model != "gpt-4o" ||
		entry.RequestGroup != "default" || entry.LocalResourceInstanceID != result.Items[len(result.Items)-1].ID {
		t.Fatalf("request identities do not match the admitted route: %#v %v", entry, err)
	}
}
