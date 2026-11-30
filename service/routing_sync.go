package service

import (
	"context"
	"log"
	"starhub/model"
	"time"
)

func RunRoutingSnapshotSync(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		if err := model.ReloadRoutingSnapshot(ctx, time.Now()); err != nil {
			log.Printf("routing snapshot reload failed: %v", err)
		}
		if err := model.RecordRoutingHeartbeat(ctx, time.Now()); err != nil {
			log.Printf("routing heartbeat failed: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
