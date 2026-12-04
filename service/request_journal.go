package service

import (
	"context"
	"log"
	"time"

	"starhub/model"
)

func RunRequestObservationRecovery(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		budget, cancel := context.WithTimeout(ctx, 5*time.Second)
		_, err := model.ReplayRequestObservations(budget, 64)
		cancel()
		if err != nil && ctx.Err() == nil {
			log.Printf("request observation recovery failed: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
