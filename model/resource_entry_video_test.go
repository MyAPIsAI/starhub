package model

import (
	"context"
	"errors"
	"strconv"
	"testing"
	"time"

	"starhub/internal/traffic"
)

func TestResourceEntryVideoContract(t *testing.T) {
	for _, code := range []int{1, 3, 14, 24, 25, 26, 43, 45} {
		t.Run(strconv.Itoa(code), func(t *testing.T) {
			input := entryExportFixture()
			input.Channels[0].TypeCode = code
			input.Channels[0].Resources[0].EndpointTypes = []string{"video-generation"}
			plan, err := prepareResourceEntry("primary", input, time.Now())
			if code != 1 && code != 45 {
				if !errors.Is(err, ErrInvalidResource) {
					t.Fatalf("unsupported video provider accepted: %v", err)
				}
				return
			}
			if err != nil || len(plan.snapshot.Instances) != 1 {
				t.Fatalf("video import failed: %v", err)
			}
			caps := plan.snapshot.Instances[0].Capabilities
			if len(caps) != 1 || caps[0] != "video" {
				t.Fatalf("video was not classified exactly: %v", caps)
			}
		})
	}
}

func TestResourceEntryVideoPublicationTrafficAndRevocation(t *testing.T) {
	newTestDB(t)
	seedEntryPublication(t)
	ctx := context.Background()
	input := entryExportFixture()
	input.Channels[0].Resources[0].EndpointTypes = []string{"video-generation"}
	receipt := importEntry(t, input)
	id, _ := strconv.ParseInt(receipt.Bindings[0].GatewayChannelID, 10, 64)
	snapshot, err := ReadTrafficConfiguration(ctx)
	if err != nil || len(snapshot.Candidates) != 0 {
		t.Fatalf("unpublished video appeared as routable: %+v %v", snapshot, err)
	}
	publishEntry(t, receipt)
	snapshot, err = ReadTrafficConfiguration(ctx)
	if err != nil || len(snapshot.Candidates) != 1 || snapshot.Candidates[0].Model != "alpha" || !snapshot.Candidates[0].Eligible {
		t.Fatalf("published video absent from traffic candidates: %+v %v", snapshot, err)
	}
	policy, managed, err := ReadResourceGatewayPolicy(ctx, id, "default", "alpha")
	if err != nil || !managed || policy == nil || !policy.Allows("/v1/video/generations", []string{"video"}, 0, 0) || policy.Allows("/v1/chat/completions", nil, 0, 0) {
		t.Fatalf("video grant crossed endpoint boundaries: %+v %v", policy, err)
	}
	rule := traffic.Rule{Model: "alpha", Group: "default", Enabled: true, Channels: []traffic.ChannelWeight{{ChannelID: id, Weight: 3}}}
	if _, err := SaveTrafficRule(ctx, rule, false, 1, snapshot.Version, snapshot.ChannelRevision); err != nil {
		t.Fatalf("video traffic rule rejected: %v", err)
	}
	input.Revision++
	input.Channels[0].Resources[0].EndpointTypes = []string{"openai"}
	importEntry(t, input)
	policy, managed, err = ReadResourceGatewayPolicy(ctx, id, "default", "alpha")
	if err != nil || !managed || policy != nil {
		t.Fatal("capability change retained video authorization", err)
	}
	if _, err := GetSatisfiedChannel("default", "alpha"); !errors.Is(err, ErrNoChannel) {
		t.Fatal("revoked video remained selectable", err)
	}
}
