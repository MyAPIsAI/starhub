package main

import (
	"testing"
	"time"

	"starhub/internal/upstream"
	"starhub/model"
)

func assertCredentialIsolated(t *testing.T, channelID int64, key string) {
	t.Helper()
	ch, err := model.GetChannelByID(channelID)
	if err != nil {
		t.Fatal(err)
	}
	var state upstream.State
	id := model.UpstreamIdentity(ch, "", key).StateID("credential")
	if err := model.DB.First(&state, "id = ?", id).Error; err != nil || state.Scope != "credential" || state.Reason != "credential_rejected" || state.OpenUntil <= time.Now().Unix() {
		t.Fatalf("credential was not isolated: %+v err=%v", state, err)
	}
}
