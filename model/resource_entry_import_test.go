package model

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"starhub/common"
	"starhub/setting"
)

func importEntry(t *testing.T, input ResourceEntryExport) *ResourceEntryImportReceipt {
	t.Helper()
	receipt, err := ImportResourceEntries(context.Background(), "primary", input, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	return receipt
}

func publishEntry(t *testing.T, receipt *ResourceEntryImportReceipt) {
	t.Helper()
	ctx := context.Background()
	catalog, err := ReadResourceCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, instance := range catalog.Snapshot.Instances {
		placement := catalog.Placements[instance.ID]
		placement.Enabled = true
		catalog, err = SaveResourcePlacement(ctx, catalog.Revision, instance.ID, placement)
		if err != nil {
			t.Fatal(err)
		}
	}
	state, err := ReadResourcePublicationContext(ctx)
	if err != nil {
		t.Fatal(err)
	}
	preview, err := PreviewResourcePublication(ctx, publicationExpected(state), receipt.Bindings)
	if err != nil || !preview.Ready {
		t.Fatalf("publication not ready: %+v %v", preview, err)
	}
	if _, err := PublishResourceGateway(ctx, publicationExpected(state), receipt.Bindings, preview.ReviewDigest, 1); err != nil {
		t.Fatal(err)
	}
}

func seedEntryPublication(t *testing.T) {
	t.Helper()
	if err := SeedOptions(); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveOption(setting.OptionKeyGroupRatio, `{"default":1,"vip":1}`, 0); err != nil {
		t.Fatal(err)
	}
}

func TestResourceEntryImportStagesEncryptedCredentialsAndPublishesExactModel(t *testing.T) {
	for _, code := range []int{1, 14, 24, 25, 26, 43, 45} {
		t.Run(strconv.Itoa(code), func(t *testing.T) {
			newTestDB(t)
			seedEntryPublication(t)
			ordinary := addChannel(t, "Existing local", "default", "ordinary", 0, 1, common.ChannelStatusEnabled)
			input := entryExportFixture()
			input.Channels[0].ID = ordinary.ID
			input.Channels[0].Resources[0].RouteKey = strconv.FormatInt(ordinary.ID, 10) + ":alpha"
			input.Channels[0].TypeCode = code
			if code == 14 {
				input.Channels[0].Resources[0].EndpointTypes = []string{"anthropic"}
			}
			if code == 24 {
				input.Channels[0].Resources[0].EndpointTypes = []string{"gemini"}
			}
			receipt := importEntry(t, input)
			id, _ := strconv.ParseInt(receipt.Bindings[0].GatewayChannelID, 10, 64)
			if id == ordinary.ID || receipt.Published {
				t.Fatal("import overwrote local ID or published")
			}
			ch, err := GetChannelByID(id)
			if err != nil || ch.Key != "entry-secret" {
				t.Fatalf("credential not usable: %v", err)
			}
			var ciphertext string
			if err := DB.Table("channels").Select("key").Where("id = ?", id).Row().Scan(&ciphertext); err != nil {
				t.Fatal(err)
			}
			if strings.Contains(ciphertext, "entry-secret") {
				t.Fatal("plaintext stored in database")
			}
			encoded, _ := json.Marshal(receipt)
			if strings.Contains(string(encoded), "entry-secret") || strings.Contains(string(encoded), "example.invalid") {
				t.Fatal("receipt leaked connection details")
			}
			if _, err := GetSatisfiedChannel("default", "alpha"); !errors.Is(err, ErrNoChannel) {
				t.Fatal("staged import became routable")
			}
			publishEntry(t, receipt)
			catalog, err := ReadPlatformCatalog()
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, channel := range catalog.Channels {
				if channel.ID == id {
					found = len(channel.Models) == 1 && channel.Models[0].UpstreamModelName == "provider-alpha" && channel.ModelMappingValid
				}
			}
			if !found {
				t.Fatal("published upstream alias missing from outgoing catalog")
			}
			candidate, err := GetSatisfiedChannel("default", "alpha")
			if err != nil || candidate.ID != id {
				t.Fatalf("published import not selectable: %v", err)
			}
			policy, managed, err := ReadResourceGatewayPolicy(context.Background(), id, "default", "alpha")
			if err != nil || !managed || policy.UpstreamModel() != "provider-alpha" {
				t.Fatalf("alias not preserved: %v", err)
			}
			if _, err := GetSatisfiedChannel("vip", "alpha"); !errors.Is(err, ErrNoChannel) {
				t.Fatal("resource crossed source group boundary")
			}
			duplicate := importEntry(t, input)
			if !duplicate.Duplicate {
				t.Fatal("identical revision not idempotent")
			}
			if _, err := GetSatisfiedChannel("default", "alpha"); err != nil {
				t.Fatal("duplicate import revoked publication")
			}
		})
	}
}

func TestResourceEntryImportRotationArchiveAndRestore(t *testing.T) {
	newTestDB(t)
	seedEntryPublication(t)
	input := entryExportFixture()
	receipt := importEntry(t, input)
	id, _ := strconv.ParseInt(receipt.Bindings[0].GatewayChannelID, 10, 64)
	publishEntry(t, receipt)
	input.Revision++
	input.Channels[0].Keys = []string{"rotated-secret"}
	input.Channels[0].EndpointGeneration = "endpoint-2"
	receipt = importEntry(t, input)
	if _, err := GetSatisfiedChannel("default", "alpha"); !errors.Is(err, ErrNoChannel) {
		t.Fatal("key rotation retained routing without republication")
	}
	ch, _ := GetChannelByID(id)
	if ch.Key != "rotated-secret" {
		t.Fatal("key was not rotated")
	}
	publishEntry(t, receipt)
	empty := input
	empty.Revision++
	empty.Channels = []ResourceEntryChannel{}
	archived := importEntry(t, empty)
	ch, _ = GetChannelByID(id)
	if archived.ArchivedChannels != 1 || ch.Key != "" || ch.Status == common.ChannelStatusEnabled {
		t.Fatal("archive did not purge credentials and disable channel")
	}
	if _, err := GetSatisfiedChannel("default", "alpha"); !errors.Is(err, ErrNoChannel) {
		t.Fatal("archived channel still routable")
	}
	input.Revision = empty.Revision + 1
	restored := importEntry(t, input)
	if restored.Bindings[0].GatewayChannelID != receipt.Bindings[0].GatewayChannelID {
		t.Fatal("restoration lost channel mapping")
	}
	if _, err := GetSatisfiedChannel("default", "alpha"); !errors.Is(err, ErrNoChannel) {
		t.Fatal("restoration granted routing")
	}
}

func TestResourceEntryImportConflictsAndOperationalOverrides(t *testing.T) {
	newTestDB(t)
	input := entryExportFixture()
	receipt := importEntry(t, input)
	id, _ := strconv.ParseInt(receipt.Bindings[0].GatewayChannelID, 10, 64)
	if err := UpdateChannelStatus(id, common.ChannelStatusManuallyDisabled); err != nil {
		t.Fatal(err)
	}
	input.Revision++
	importEntry(t, input)
	ch, _ := GetChannelByID(id)
	if ch.Status != common.ChannelStatusManuallyDisabled {
		t.Fatal("local operational disable overwritten")
	}
	changed := entryExportFixture()
	changed.Revision = input.Revision
	changed.Channels[0].Keys = []string{"other-secret"}
	if _, err := ImportResourceEntries(context.Background(), "primary", changed, time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("same revision accepted different content")
	}
	if _, err := ImportResourceEntries(context.Background(), "primary", entryExportFixture(), time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("old revision accepted")
	}
	if _, err := ImportResourceEntries(context.Background(), "other", input, time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("source takeover accepted")
	}
	ch.BaseURL = "https://local-edit.invalid"
	if err := UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	input.Revision++
	if _, err := ImportResourceEntries(context.Background(), "primary", input, time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("local edits silently overwritten")
	}
	ch, _ = GetChannelByID(id)
	if ch.BaseURL != "https://local-edit.invalid" {
		t.Fatal("conflicting import modified local config")
	}
}

func TestResourceEntryImportRollbackAndConcurrentReplay(t *testing.T) {
	newTestDB(t)
	if err := DB.Exec(`CREATE TRIGGER reject_entry_state BEFORE INSERT ON resource_entry_import_states BEGIN SELECT RAISE(ABORT, 'test failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := ImportResourceEntries(context.Background(), "primary", entryExportFixture(), time.Now()); err == nil {
		t.Fatal("expected injected persistence failure")
	}
	for _, table := range []string{"channels", "resource_entry_channel_mappings", "resource_gateway_managed_channels", "resource_placement_records"} {
		var count int64
		if err := DB.Table(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("partial import survived in %s: %d %v", table, count, err)
		}
	}
	if err := DB.Exec(`DROP TRIGGER reject_entry_state`).Error; err != nil {
		t.Fatal(err)
	}
	input := entryExportFixture()
	var wg sync.WaitGroup
	errorsCh := make(chan error, 3)
	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := ImportResourceEntries(context.Background(), "primary", input, time.Now())
			errorsCh <- err
		}()
	}
	wg.Wait()
	close(errorsCh)
	for err := range errorsCh {
		if err != nil {
			t.Fatal(err)
		}
	}
	var count int64
	if err := DB.Model(&Channel{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("concurrent import duplicated channels")
	}
}

func TestResourceEntryEmptySourceGroupCannotBeExpanded(t *testing.T) {
	newTestDB(t)
	input := entryExportFixture()
	input.Channels[0].Resources[0].Groups = []string{}
	importEntry(t, input)
	catalog, err := ReadResourceCatalog(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	instance := catalog.Snapshot.Instances[0]
	if instance.AllowedGroups == nil || len(*instance.AllowedGroups) != 0 {
		t.Fatal("empty source scope lost in serialization")
	}
	name := "alpha"
	if _, err := SaveResourcePlacement(context.Background(), catalog.Revision, instance.ID, ResourcePlacement{ModelID: &name, GroupIDs: []string{"default"}, Enabled: true}); !errors.Is(err, ErrInvalidResource) {
		t.Fatal("source scope expanded")
	}
}

func TestResourceEntryImportPinsInventoryAgainstOtherWriters(t *testing.T) {
	newTestDB(t)
	importEntry(t, entryExportFixture())
	catalog, err := ReadResourceCatalog(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	snapshot := resourceFixture()
	snapshot.Sequence = 100
	if _, err := SaveResourceSnapshot(context.Background(), catalog.Revision, snapshot); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("manual inventory replaced importer-owned inventory")
	}
	push := ResourceDirectoryPush{Schema: ResourceDirectorySchema, Source: snapshot.Source, Snapshot: snapshot}
	push.Checksum = push.ContentChecksum()
	if _, _, err := ApplyResourceDirectory(context.Background(), push, time.Now()); !errors.Is(err, ErrResourceConflict) {
		t.Fatalf("directory producer replaced importer inventory: %v", err)
	}
	if !importEntry(t, entryExportFixture()).Duplicate {
		t.Fatal("rejected competing writes damaged importer state")
	}
}

func TestResourceEntryImportOnlyRevokesChangedChannelAndTracksChecks(t *testing.T) {
	newTestDB(t)
	seedEntryPublication(t)
	input := entryExportFixture()
	second := input.Channels[0]
	second.ID, second.Name = 100001, "Second upstream"
	second.Resources = append([]ResourceEntryResource{}, second.Resources...)
	second.Resources[0].RouteKey = "100001:alpha"
	second.Resources[0].Groups = []string{"vip"}
	input.Channels = append(input.Channels, second)
	receipt := importEntry(t, input)
	publishEntry(t, receipt)
	input.Revision++
	input.Channels[0].Keys = []string{"rotated-key"}
	importEntry(t, input)
	if _, err := GetSatisfiedChannel("default", "alpha"); !errors.Is(err, ErrNoChannel) {
		t.Fatal("changed channel retained publication")
	}
	if _, err := GetSatisfiedChannel("vip", "alpha"); err != nil {
		t.Fatal("unchanged channel lost publication")
	}
	status, err := ReadResourceEntryImportStatus(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	later := time.Unix(status.CheckedAt, 0).Add(time.Minute)
	duplicate, err := ImportResourceEntries(context.Background(), "primary", input, later)
	if err != nil || !duplicate.Duplicate {
		t.Fatalf("recheck: %v", err)
	}
	checked, err := ReadResourceEntryImportStatus(context.Background())
	if err != nil || checked.CheckedAt != later.Unix() || checked.ImportedAt != status.ImportedAt {
		t.Fatal("successful recheck did not update freshness independently")
	}
}
