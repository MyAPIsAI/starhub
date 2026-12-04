package service

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"starhub/model"
)

func TestProductionQuarantineIsolatesBadItemAndPreservesEvidence(t *testing.T) {
	resourceTestDB(t)
	for _, id := range []string{"a-good", "b-bad", "c-good"} {
		if err := model.DB.Create(&model.ProductionAttemptRecord{ID: id, Minute: 60, Payload: `{"attempt_id":"` + id + `"}`}).Error; err != nil {
			t.Fatal(err)
		}
	}
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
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
			if item.ID == "b-bad" {
				w.WriteHeader(400)
				_, _ = w.Write([]byte(`{"code":"invalid_metadata","field":"attempts[0].outcome"}`))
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
	var rows []model.ProductionAttemptRecord
	model.DB.Order("id").Find(&rows)
	if calls != 5 || rows[0].DeliveredAt == 0 || rows[2].DeliveredAt == 0 || rows[1].DeliveredAt != 0 || rows[1].QuarantinedAt == 0 || rows[1].Payload != `{"attempt_id":"b-bad"}` {
		t.Fatalf("calls=%d rows=%+v", calls, rows)
	}
	if err := model.RequeueProductionAttempts(t.Context(), []string{"b-bad", "missing"}); !errors.Is(err, model.ErrProductionQuarantine) {
		t.Fatal(err)
	}
	model.DB.First(&rows[1], "id=?", "b-bad")
	if rows[1].QuarantinedAt == 0 {
		t.Fatal("partial requeue did not roll back")
	}
	if _, err := model.PruneProductionTelemetry(time.Now()); err != nil {
		t.Fatal(err)
	}
	var retained model.ProductionAttemptRecord
	if err := model.DB.First(&retained, "id=?", "b-bad").Error; err != nil {
		t.Fatal("quarantine evidence pruned", err)
	}
	if err := model.RequeueProductionAttempts(t.Context(), []string{"b-bad"}); err != nil {
		t.Fatal(err)
	}
	model.DB.First(&retained, "id=?", "b-bad")
	if retained.QuarantinedAt != 0 || retained.DeliveredAt != 0 || retained.Payload != rows[1].Payload {
		t.Fatal("requeue changed delivery evidence")
	}
}

func TestProductionQuarantineBoundsDiagnosticRequestsAndKeepsGlobalErrorsRetryable(t *testing.T) {
	for _, body := range []string{`{"code":"invalid_metadata","field":"attempts[0].outcome"}`, `{"code":"unsupported_schema","field":"schema"}`, ``} {
		t.Run(body, func(t *testing.T) {
			resourceTestDB(t)
			for i := range 64 {
				id := string(rune('A' + i))
				if err := model.DB.Create(&model.ProductionAttemptRecord{ID: id, Minute: 60, Payload: `{"attempt_id":"x"}`}).Error; err != nil {
					t.Fatal(err)
				}
			}
			calls := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.WriteHeader(400)
				_, _ = w.Write([]byte(body))
			}))
			defer server.Close()
			t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", server.URL)
			if err := DeliverProductionAttemptsOnce(t.Context()); err == nil {
				t.Fatal("rejection hidden")
			}
			var pending, quarantined int64
			model.DB.Model(&model.ProductionAttemptRecord{}).Where("delivered_at=0").Count(&pending)
			model.DB.Model(&model.ProductionAttemptRecord{}).Where("quarantined_at>0").Count(&quarantined)
			if pending != 64 || calls > 15 {
				t.Fatalf("pending=%d calls=%d", pending, calls)
			}
			if strings.Contains(body, "unsupported_schema") && (quarantined != 0 || calls != 1) {
				t.Fatal("global schema rejection quarantined valid items")
			}
			if body == "" && quarantined != 0 {
				t.Fatal("opaque global failure quarantined all rows")
			}
		})
	}
}
