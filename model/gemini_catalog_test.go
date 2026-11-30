package model

import (
	"context"
	"testing"
)

func TestNativeGeminiCatalogTracksPublishedAuthorization(t *testing.T) {
	ch, _, bindings := publicationFixture(t)
	ch.Type = 25
	if err := UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	catalog, err := ReadResourceCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	snapshot := *catalog.Snapshot
	snapshot.Sequence++
	for i := range snapshot.Instances {
		snapshot.Instances[i].Protocols = []string{"Gemini"}
	}
	if _, err := SaveResourceSnapshot(ctx, catalog.Revision, snapshot); err != nil {
		t.Fatal(err)
	}
	publishReviewedFixture(t, bindings)
	names, err := ListNativeGeminiModels(ctx, "default")
	if err != nil || len(names) != 1 || names[0] != "alpha" {
		t.Fatalf("native publication scope: %v %v", names, err)
	}
	if err := DB.Model(&ResourceGatewayManagedChannel{}).Where("channel_id = ?", ch.ID).Update("active", false).Error; err != nil {
		t.Fatal(err)
	}
	names, err = ListNativeGeminiModels(ctx, "default")
	if err != nil || len(names) != 0 {
		t.Fatalf("revoked publication remained visible: %v %v", names, err)
	}
}
