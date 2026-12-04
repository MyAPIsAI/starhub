package service

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"starhub/model"
)

func TestProductionQuarantineLegacyReceiverRequiresHealthyReceipt(t *testing.T) {
	resourceTestDB(t)
	for _, id := range []string{"a-bad", "b-good"} {
		if err := model.DB.Create(&model.ProductionAttemptRecord{ID: id, Minute: 60, Payload: `{"attempt_id":"` + id + `"}`}).Error; err != nil {
			t.Fatal(err)
		}
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var batch struct {
			Attempts []struct {
				ID string `json:"attempt_id"`
			} `json:"attempts"`
		}
		if err := json.NewDecoder(r.Body).Decode(&batch); err != nil {
			t.Error(err)
		}
		ids := []string{}
		for _, item := range batch.Attempts {
			if item.ID == "a-bad" {
				w.WriteHeader(400)
				return
			}
			ids = append(ids, item.ID)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"accepted_ids": ids})
	}))
	defer server.Close()
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", server.URL)
	if err := DeliverProductionAttemptsOnce(t.Context()); !errors.Is(err, model.ErrProductionQuarantine) {
		t.Fatal(err)
	}
	var bad, good model.ProductionAttemptRecord
	model.DB.First(&bad, "id=?", "a-bad")
	model.DB.First(&good, "id=?", "b-good")
	if bad.QuarantinedAt == 0 || bad.DeliveredAt != 0 || good.DeliveredAt == 0 {
		t.Fatal("legacy partial rejection did not isolate safely", bad, good)
	}
}
