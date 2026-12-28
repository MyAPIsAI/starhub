package controller

import (
	"net/http/httptest"
	"starhub/common"
	"starhub/model"
	"testing"
)

func TestPlazaChannelVendorsAndFormatsUseEnabledResources(t *testing.T) {
	newTestDB(t)
	ch := mustChannel(t, "public vendor", "gpt-4o", "fixture", common.ChannelStatusEnabled)
	ch.Vendor = "Acme"
	ch.SupportedProtocols = []string{"Gemini"}
	if err := model.UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	rows, err := buildPlazaRows(t.Context(), "default", "default", 0)
	if err != nil {
		t.Fatal(err)
	}
	var found *plazaRow
	for i := range rows {
		if rows[i].ID == "gpt-4o" {
			found = &rows[i]
		}
	}
	if found == nil || found.Vendor != "channel:acme" || found.VendorDisplay != "Acme" || len(found.Protocols) != 1 || found.Protocols[0] != "Gemini" {
		t.Fatalf("configured vendor/formats not projected: %+v %v", found, err)
	}
	filter := parsePlazaFilters(httptest.NewRequest("GET", "/api/plaza/models?vendors=channel:acme&q=Acme", nil))
	if !filter.matches(found) {
		t.Fatal("configured vendor not searchable")
	}
	other := mustChannel(t, "second vendor", "gpt-4o", "fixture2", common.ChannelStatusEnabled)
	other.Vendor = "Second"
	if err := model.UpdateChannel(other); err != nil {
		t.Fatal(err)
	}
	rows, err = buildPlazaRows(t.Context(), "default", "default", 0)
	if err != nil {
		t.Fatal(err)
	}
	for i := range rows {
		if rows[i].ID == "gpt-4o" {
			found = &rows[i]
		}
	}
	if len(found.ChannelVendors) != 2 || !filter.matches(found) {
		t.Fatalf("multiple vendors lost: %+v", found)
	}
	if _, err := model.SetChannelResourceEnabled(other.ID, "gpt-4o", false); err != nil {
		t.Fatal(err)
	}
	rows, err = buildPlazaRows(t.Context(), "default", "default", 0)
	if err != nil {
		t.Fatal(err)
	}
	for i := range rows {
		if rows[i].ID == "gpt-4o" {
			found = &rows[i]
		}
	}
	if len(found.ChannelVendors) != 1 || found.ChannelVendors[0].Name != "Acme" {
		t.Fatal("closed supplier leaked into active vendor projection", found)
	}
}
