package model

import (
	"context"
	"errors"
	"strconv"
	"testing"
	"time"

	"starhub/relay/channel/azure"
)

func TestAzureResourceEntryValidationAndVersionDrift(t *testing.T) {
	newTestDB(t)
	seedEntryPublication(t)
	input := entryExportFixture()
	input.Channels[0].TypeCode = 3
	receipt := importEntry(t, input)
	id, _ := strconv.ParseInt(receipt.Bindings[0].GatewayChannelID, 10, 64)
	ch, err := GetChannelByID(id)
	if err != nil || ch.APIVersion != azure.DefaultAPIVersion {
		t.Fatalf("Azure default not stored: %v", err)
	}
	publishEntry(t, receipt)
	input.Revision++
	input.Channels[0].APIVersion = "2024-10-21"
	importEntry(t, input)
	ch, err = GetChannelByID(id)
	if err != nil || ch.APIVersion != "2024-10-21" {
		t.Fatalf("Azure version not updated: %v", err)
	}
	ch.APIVersion = "2025-01-01-preview"
	if err := UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	if _, err := ImportResourceEntries(context.Background(), "primary", input, time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatalf("version drift accepted: %v", err)
	}
}

func TestAzureResourceEntryRejectsUnsupportedOptionsAtomically(t *testing.T) {
	newTestDB(t)
	input := entryExportFixture()
	for _, endpoint := range []string{"openai-response", "embeddings", "image-generation"} {
		bad := entryExportFixture().Channels[0]
		bad.ID, bad.TypeCode = 2, 3
		bad.Resources[0].RouteKey = "2:alpha"
		bad.Resources[0].EndpointTypes = []string{endpoint}
		input.Channels = append(input.Channels[:1], bad)
		if _, err := ImportResourceEntries(context.Background(), "primary", input, time.Now()); !errors.Is(err, ErrInvalidResource) {
			t.Fatalf("unsupported endpoint accepted: %v", err)
		}
		var count int64
		DB.Model(&Channel{}).Count(&count)
		if count != 0 {
			t.Fatal("partial import committed")
		}
	}
}
