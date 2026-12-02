package controller

import (
	"starhub/common"
	"starhub/model"
	"testing"
)

func TestModelListingPermissionsAndCatalogAvailability(t *testing.T) {
	newTestDB(t)
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: "listing-fixture"}); err != nil {
		t.Fatal(err)
	}
	request := testRequest{method: "PUT", target: "/api/plaza/listings", role: common.RoleUser, body: `{"model":"listing-fixture","listed":false,"expected_revision":0}`}
	expectStatus(t, call(ModelListings, request), 403)
	request.role = common.RoleAdmin
	expectStatus(t, call(ModelListings, request), 200)
	expectStatus(t, call(ModelListings, request), 409)
	rows, err := buildPlazaRows(t.Context(), "default", "default", 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		if row.ID == "listing-fixture" {
			t.Fatal("unlisted model still advertised")
		}
	}
	request.method = "GET"
	expectStatus(t, call(ModelListings, request), 200)
}
