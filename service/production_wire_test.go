package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"starhub/metric"
	"starhub/model"
)

func TestProductionDeliveryProjectsStrictReceiverSchemaAndPreservesLocalTrace(t *testing.T) {
	resourceTestDB(t)
	t.Setenv("NODE_NAME", "fixture-node")
	t.Setenv("ROUTING_PROTECTION_SOURCE", "talen")
	now := time.Now()
	id := uuid.NewString()
	local := metric.ProductionAttempt{ID: id, AttemptMetadata: metric.AttemptMetadata{RoutingTrace: json.RawMessage(`{"schema":"routing_trace_v1"}`), ResourceKey: "resource", Generation: "generation", Affinity: "disabled", RequestedCapabilities: []string{"gemini", "vision", "vision"}}, ChannelID: 1, Model: "test-model", StartedAt: now.UnixMilli(), EndedAt: now.UnixMilli(), Outcome: "success", Status: 200}
	raw, _ := json.Marshal(local)
	row := model.ProductionAttemptRecord{ID: id, Minute: now.Unix() / 60 * 60, Payload: string(raw)}
	if err := model.DB.Create(&row).Error; err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		if path := os.Getenv("STARHUB_ATTEMPT_FIXTURE"); path != "" {
			fixture, _ := json.Marshal(map[string]any{"attempt_batch": json.RawMessage(raw)})
			if err := os.WriteFile(path, fixture, 0600); err != nil {
				t.Error(err)
			}
		}
		var batch struct {
			Schema   int               `json:"schema"`
			Source   string            `json:"source"`
			Node     string            `json:"instance_id"`
			Attempts []json.RawMessage `json:"attempts"`
		}
		if err := json.Unmarshal(raw, &batch); err != nil || len(batch.Attempts) != 1 {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		var fields map[string]json.RawMessage
		_ = json.Unmarshal(batch.Attempts[0], &fields)
		if _, present := fields["routing_trace"]; present {
			t.Error("local trace violates strict receiver schema")
			w.WriteHeader(400)
			return
		}
		var features []string
		_ = json.Unmarshal(fields["requested_capabilities"], &features)
		if len(features) != 1 || features[0] != "vision" {
			t.Error("protocol was exported as a model feature")
		}
		fmt.Fprintf(w, `{"accepted_ids":[%q]}`, id)
	}))
	defer server.Close()
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", server.URL)
	if err := DeliverProductionAttemptsOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := model.DB.First(&row, "id = ?", id).Error; err != nil || row.DeliveredAt == 0 || !bytes.Contains([]byte(row.Payload), []byte("routing_trace")) {
		t.Fatal("wire projection changed local evidence", err)
	}
}
