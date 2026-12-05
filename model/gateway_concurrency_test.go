package model

import (
	"errors"
	"path/filepath"
	"testing"

	"starhub/config"
)

func TestGatewayConcurrencyPersistsReloadsAndSurvivesLegacySaves(t *testing.T) {
	path := filepath.Join(t.TempDir(), "gateway.db")
	defaults := map[string]string{config.OptionAccountConcurrencyLimit: "50", config.OptionGlobalConcurrencyLimit: "0"}
	if err := config.ApplyConcurrencyOptions(defaults); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = CloseDB(); _ = config.ApplyConcurrencyOptions(defaults) })
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	if err := SeedOptions(); err != nil {
		t.Fatal(err)
	}
	state, err := ReadGatewayOptions(t.Context())
	if err != nil || len(state.Options) != 8 {
		t.Fatal(state, err)
	}
	for i := range state.Options {
		switch state.Options[i].Key {
		case config.OptionAccountConcurrencyLimit:
			state.Options[i].Value = "75"
		case config.OptionGlobalConcurrencyLimit:
			state.Options[i].Value = "200"
		}
	}
	version, err := SaveGatewayOptions(t.Context(), state.Options, 1, state.Version)
	if err != nil {
		t.Fatal(err)
	}
	if config.Current().AccountConcurrencyLimit != 50 {
		t.Fatal("unloaded save changed runtime")
	}
	if changed, err := RefreshOptionsOnce(); err != nil || !changed {
		t.Fatal("watcher reload did not apply persisted policy", changed, err)
	}
	if config.Current().AccountConcurrencyLimit != 75 || config.Current().GlobalConcurrencyLimit != 200 || LoadedOptionVersion() != version {
		t.Fatal("runtime policy not loaded", config.Current())
	}
	legacy := []Option{{Key: config.OptionIPRateLimit, Value: "300"}, {Key: config.OptionUserRateLimit, Value: "150"}, {Key: config.OptionTokenRateLimit, Value: "90"}, {Key: config.OptionModelRateLimit, Value: "400"}}
	six := append(append([]Option{}, legacy...), Option{Key: config.OptionAccountConcurrencyLimit, Value: "75"}, Option{Key: config.OptionGlobalConcurrencyLimit, Value: "200"})
	if version, err = SaveGatewayOptions(t.Context(), six, 1, version); err != nil {
		t.Fatal("previous limits page rejected", err)
	}
	if _, err := SaveGatewayOptions(t.Context(), legacy, 1, version); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveGatewayOptions(t.Context(), legacy, 1, state.Version); !errors.Is(err, ErrOptionVersionConflict) {
		t.Fatal("stale version accepted", err)
	}
	if err := CloseDB(); err != nil {
		t.Fatal(err)
	}
	_ = config.ApplyConcurrencyOptions(defaults)
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	if err := SeedOptions(); err != nil {
		t.Fatal(err)
	}
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	if config.Current().AccountConcurrencyLimit != 75 || config.Current().GlobalConcurrencyLimit != 200 {
		t.Fatal("restart or legacy client reset concurrency")
	}
}

func TestGatewayConcurrencyBackfillsOldDatabaseAndRejectsPartialPolicy(t *testing.T) {
	newTestDB(t)
	_ = config.ApplyConcurrencyOptions(map[string]string{config.OptionAccountConcurrencyLimit: "50", config.OptionGlobalConcurrencyLimit: "0"})
	if err := SeedOptions(); err != nil {
		t.Fatal(err)
	}
	if err := DB.Where("key IN ?", []string{config.OptionAccountConcurrencyLimit, config.OptionGlobalConcurrencyLimit}).Delete(&Option{}).Error; err != nil {
		t.Fatal(err)
	}
	state, err := ReadGatewayOptions(t.Context())
	if err != nil || len(state.Options) != 8 {
		t.Fatal("old store is unreadable", state, err)
	}
	if err := SeedOptions(); err != nil {
		t.Fatal(err)
	}
	if value, ok, err := GetOption(config.OptionAccountConcurrencyLimit); err != nil || !ok || value != "50" {
		t.Fatal(value, ok, err)
	}
	if _, err := SaveGatewayOptions(t.Context(), state.Options[:5], 1, state.Version); !errors.Is(err, ErrInvalidGatewayOptions) {
		t.Fatal("partial concurrency policy accepted", err)
	}
	bad := append([]Option(nil), state.Options...)
	bad[len(bad)-1].Key = config.OptionAccountConcurrencyLimit
	if _, err := SaveGatewayOptions(t.Context(), bad, 1, state.Version); !errors.Is(err, ErrInvalidGatewayOptions) {
		t.Fatal("duplicate key accepted", err)
	}
}
