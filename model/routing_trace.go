package model

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"time"
)

type RoutingTraceAttempt struct {
	AttemptID            string                      `json:"attempt_id"`
	Node                 string                      `json:"node"`
	ChannelID            string                      `json:"channel_id"`
	Model                string                      `json:"model"`
	UpstreamModel        string                      `json:"upstream_model,omitempty"`
	Group                string                      `json:"group"`
	Stage                string                      `json:"stage"`
	Selection            string                      `json:"selection"`
	ResourceID           string                      `json:"resource_id,omitempty"`
	ProtectionResourceID string                      `json:"protection_resource_id,omitempty"`
	SnapshotVersion      string                      `json:"snapshot_version,omitempty"`
	SnapshotChecksum     string                      `json:"snapshot_checksum,omitempty"`
	PublicationID        string                      `json:"publication_id,omitempty"`
	Sources              []ResourcePublicationSource `json:"sources,omitempty"`
	SourceCount          int                         `json:"source_count,omitempty"`
	SourceDigest         string                      `json:"source_digest,omitempty"`
	StartedAt            int64                       `json:"started_at"`
	EndedAt              int64                       `json:"ended_at,omitempty"`
	Sent                 bool                        `json:"sent"`
	Status               int                         `json:"status,omitempty"`
	Outcome              string                      `json:"outcome,omitempty"`
}

func RoutingNodeID() string {
	if node := os.Getenv("NODE_NAME"); node != "" {
		return node
	}
	return routingBootID
}

// CaptureRoutingTrace uses only request-owned route and publication snapshots.
func CaptureRoutingTrace(ch *Channel, name, group, attemptID string) RoutingTraceAttempt {
	trace := RoutingTraceAttempt{AttemptID: attemptID, Node: RoutingNodeID(), ChannelID: strconv.FormatInt(ch.ID, 10), Model: name, UpstreamModel: ch.RuntimeModel, Group: group, Stage: ch.RuntimeStage.String(), Selection: "ordinary_channel", StartedAt: time.Now().UnixMilli()}
	if trace.UpstreamModel == "" {
		trace.UpstreamModel = name
	}
	if route := ch.RuntimeRoute; route != nil {
		trace.SnapshotVersion = route.SnapshotVersion
		trace.SnapshotChecksum = route.SnapshotChecksum
		if route.OrdinaryFallback {
			trace.ProtectionResourceID = route.Item.ResourceID
		} else {
			trace.ResourceID = route.Item.ResourceID
			trace.Selection = "scored_instance"
		}
	}
	if origin := ch.RuntimePublication; origin != nil {
		trace.PublicationID = strconv.FormatInt(origin.PublicationID, 10)
		trace.SourceCount = len(origin.Sources)
		raw, _ := json.Marshal(origin.Sources)
		trace.SourceDigest = fmt.Sprintf("sha256:%x", sha256.Sum256(raw))
		trace.Sources = append([]ResourcePublicationSource{}, origin.Sources[:min(16, len(origin.Sources))]...)
		if trace.Selection != "scored_instance" {
			trace.Selection = "publication_sources"
		}
	}
	return trace
}

func EncodeRoutingTrace(attempts []RoutingTraceAttempt) string {
	if len(attempts) == 0 {
		return ""
	}
	raw, _ := json.Marshal(struct {
		Schema   string                `json:"schema"`
		Attempts []RoutingTraceAttempt `json:"attempts"`
	}{"routing_trace_v1", attempts})
	return string(raw)
}
