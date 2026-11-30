package model

import (
	"context"
	"testing"
)

func TestModelInputLimitPersistsIndependentlyOfContextAndOutput(t *testing.T) {
	newTestDB(t)
	catalog, err := ReadModelMetadataCatalog(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	meta := &ModelMeta{Model: "input-limit", ContextLength: 1048576, MaxInput: 524288, MaxOutput: 131072}
	if _, err := UpsertModelMetaIfRevision(context.Background(), meta, catalog.Revision); err != nil {
		t.Fatal(err)
	}
	catalog, err = ReadModelMetadataCatalog(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Models) != 1 || catalog.Models[0].MaxInput != 524288 || catalog.Models[0].ContextLength != 1048576 || catalog.Models[0].MaxOutput != 131072 {
		t.Fatalf("limits lost: %+v", catalog.Models)
	}
}
