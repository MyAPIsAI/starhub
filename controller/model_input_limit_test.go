package controller

import (
	"starhub/model"
	"testing"
)

func TestModelInputLimitsRejectInvalidContextBounds(t *testing.T) {
	for _, meta := range []model.ModelMeta{{MaxInput: -1}, {ContextLength: 100, MaxInput: 101}, {ContextLength: 100, MaxOutput: 101}} {
		if validateModelMeta(&meta) == nil {
			t.Fatalf("invalid limits accepted: %+v", meta)
		}
	}
	if err := validateModelMeta(&model.ModelMeta{ContextLength: 1048576, MaxInput: 524288, MaxOutput: 131072}); err != nil {
		t.Fatal(err)
	}
}
