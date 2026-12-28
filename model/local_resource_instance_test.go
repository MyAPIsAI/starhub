package model

import (
	"errors"
	"testing"

	"starhub/common"
	"starhub/internal/upstream"
	"starhub/setting"
)

func TestLocalResourceMigrationAdmissionAndRetirement(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	ch := addChannel(t, "local instances", "default,vip", "alpha,beta", 3, 2, common.ChannelStatusEnabled)
	if _, err := SetChannelResourceEnabled(ch.ID, "beta", false); err != nil {
		t.Fatal(err)
	}
	base, err := ReadLocalResourceCatalog(t.Context(), ch.ID)
	if err != nil || base.Mode != "legacy" {
		t.Fatalf("legacy read %#v %v", base, err)
	}
	if _, err := SaveLocalResource(t.Context(), ch.ID, base.ConfigurationRevision-1, LocalResourceInstance{}, false, true); !errors.Is(err, ErrLocalResourceConflict) {
		t.Fatalf("stale migration accepted: %v", err)
	}
	catalog, err := SaveLocalResource(t.Context(), ch.ID, base.ConfigurationRevision, LocalResourceInstance{}, false, true)
	if err != nil || catalog.Mode != "local" || len(catalog.Items) != 2 || !catalog.Items[0].Enabled || catalog.Items[1].Enabled {
		t.Fatalf("migration %#v %v", catalog, err)
	}
	inherited, err := GetSatisfiedChannelTraffic("vip", "alpha", nil, 0, "", nil, upstream.Profile{Protocol: "OpenAI"})
	if err != nil || inherited.RuntimeLocalResource.ID != catalog.Items[0].ID || inherited.RuntimeModel != "" {
		t.Fatalf("legacy projection changed: %#v %v", inherited, err)
	}
	if _, err := GetSatisfiedChannelTraffic("default", "beta", nil, 0, "", nil, upstream.Profile{Protocol: "OpenAI"}); !errors.Is(err, ErrNoChannel) {
		t.Fatalf("disabled model reopened: %v", err)
	}
	alpha := catalog.Items[0]
	priority := int64(9)
	alias := LocalResourceInstance{Model: "alpha", UpstreamModel: "provider-alpha", Protocol: "Anthropic", Groups: []string{"default"}, Priority: &priority, Enabled: true}
	aliased, err := SaveLocalResource(t.Context(), ch.ID, catalog.ConfigurationRevision, alias, false, false)
	if err != nil {
		t.Fatal(err)
	}
	one := aliased.Items[2]
	if one.ID == alpha.ID {
		t.Fatal("instance was not independent")
	}
	if _, err := SaveLocalResource(t.Context(), ch.ID, catalog.ConfigurationRevision, alias, false, false); !errors.Is(err, ErrInvalidLocalResource) {
		t.Fatalf("duplicate accepted: %v", err)
	}
	unrelated := alias
	unrelated.Groups = []string{"never-granted"}
	if _, err := SaveLocalResource(t.Context(), ch.ID, catalog.ConfigurationRevision, unrelated, false, false); !errors.Is(err, ErrInvalidLocalResource) {
		t.Fatalf("new group incorrectly granted: %v", err)
	}
	profile := upstream.Profile{Capability: "claude", Protocol: "Anthropic"}
	selected, err := GetSatisfiedChannelTraffic("default", "alpha", nil, 0, "", nil, profile)
	if err != nil || selected.RuntimeModel != "provider-alpha" || selected.RuntimeLocalResource.ID != one.ID {
		t.Fatalf("selected instance %#v %v", selected, err)
	}
	alternate, err := GetSatisfiedChannelTraffic("vip", "alpha", nil, 0, "", nil, profile)
	if err != nil || alternate.RuntimeLocalResource.ID != alpha.ID {
		t.Fatalf("group override leaked %#v %v", alternate, err)
	}
	key, _ := selected.ProtectedKey(selected.SelectKey())
	if err := verifyLocalResourceAttempt(t.Context(), selected, "default", "alpha", key, "Anthropic"); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveLocalResource(t.Context(), ch.ID, catalog.ConfigurationRevision, one, true, false); err != nil {
		t.Fatal(err)
	}
	if err := verifyLocalResourceAttempt(t.Context(), selected, "default", "alpha", key, "Anthropic"); !errors.Is(err, ErrLocalResourceConflict) {
		t.Fatalf("retired attempt was allowed: %v", err)
	}
	if err := verifyLocalResourceAttempt(t.Context(), alternate, "vip", "alpha", key, "Anthropic"); err != nil {
		t.Fatal("unrelated instance changed", err)
	}
	var retired LocalResourceInstance
	if err := DB.First(&retired, one.ID).Error; err != nil || retired.RetiredAt == 0 || retired.Enabled {
		t.Fatalf("historical identity missing %#v %v", retired, err)
	}
}

func TestLocalResourceManagedChannelRequiresPublication(t *testing.T) {
	newTestDB(t)
	ch := addChannel(t, "managed", "default", "alpha", 0, 1, common.ChannelStatusEnabled)
	managedGatewayFixture(t, ch, true, ResourceGatewayRoute{Model: "alpha", Group: "default"})
	base, err := ReadLocalResourceCatalog(t.Context(), ch.ID)
	if err != nil || base.Mode != "published" {
		t.Fatalf("managed catalog %#v %v", base, err)
	}
	if _, err := SaveLocalResource(t.Context(), ch.ID, base.ConfigurationRevision, LocalResourceInstance{}, false, true); !errors.Is(err, ErrLocalResourceUnavailable) {
		t.Fatalf("managed channel bypassed publication: %v", err)
	}
}
