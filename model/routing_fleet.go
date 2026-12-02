package model

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"strings"
	"time"
)

var ErrRoutingFleetConflict = errors.New("fleet revision changed; reload and retry")

type RoutingFleetPolicy struct {
	ID               int      `gorm:"primaryKey;autoIncrement:false" json:"-"`
	Revision         int64    `json:"revision"`
	Expected         []string `gorm:"serializer:json;type:text" json:"expected"`
	HeartbeatSeconds int64    `json:"heartbeat_seconds"`
	LoadLagSeconds   int64    `json:"load_lag_seconds"`
}
type RoutingFleetMember struct {
	ID             string `json:"instance_id"`
	State          string `json:"state"`
	LoadLagSeconds *int64 `json:"load_lag_seconds"`
}
type RoutingFleetObservation struct {
	Policy     RoutingFleetPolicy         `json:"policy"`
	Complete   bool                       `json:"complete"`
	Members    []RoutingFleetMember       `json:"members"`
	Unexpected []string                   `json:"unexpected"`
	Instances  []RoutingInstanceHeartbeat `json:"instances"`
	ObservedAt time.Time                  `json:"observed_at"`
}

func ReadRoutingFleetPolicy(ctx context.Context) (RoutingFleetPolicy, error) {
	p := RoutingFleetPolicy{ID: 1, Expected: []string{}, HeartbeatSeconds: 30, LoadLagSeconds: 60}
	err := DB.WithContext(ctx).First(&p, 1).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = nil
	}
	return p, err
}
func SaveRoutingFleetPolicy(ctx context.Context, p RoutingFleetPolicy, expected int64) (*RoutingFleetPolicy, error) {
	if expected < 0 || expected >= maxSLARevision || len(p.Expected) > 1000 || p.HeartbeatSeconds < 5 || p.HeartbeatSeconds > 300 || p.LoadLagSeconds < 0 || p.LoadLagSeconds > 300 {
		return nil, errors.New("invalid fleet policy")
	}
	seen := map[string]bool{}
	for _, id := range p.Expected {
		if id == "" || len(id) > 128 || strings.TrimSpace(id) != id || seen[id] {
			return nil, errors.New("expected process IDs must be unique")
		}
		seen[id] = true
	}
	if p.Expected == nil {
		p.Expected = []string{}
	}
	p.ID = 1
	p.Revision = expected + 1
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if expected == 0 {
			result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&p)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrRoutingFleetConflict
			}
			return nil
		}
		result := tx.Model(&RoutingFleetPolicy{}).Where("id = 1 AND revision = ?", expected).Select("revision", "expected", "heartbeat_seconds", "load_lag_seconds").Updates(&p)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrRoutingFleetConflict
		}
		return nil
	})
	return &p, err
}
func ReadRoutingFleet(ctx context.Context, now time.Time) (*RoutingFleetObservation, error) {
	p, err := ReadRoutingFleetPolicy(ctx)
	if err != nil {
		return nil, err
	}
	result := &RoutingFleetObservation{Policy: p, Members: []RoutingFleetMember{}, Unexpected: []string{}, Instances: []RoutingInstanceHeartbeat{}, ObservedAt: now, Complete: len(p.Expected) > 0}
	// Keep stale members visible. A short heartbeat list alone cannot prove completeness.
	if err := DB.WithContext(ctx).Where("last_seen >= ? OR id IN ?", now.Add(-24*time.Hour), p.Expected).Order("id").Find(&result.Instances).Error; err != nil {
		return nil, err
	}
	var receipt RoutingSnapshotRecord
	err = DB.WithContext(ctx).Omit("payload").First(&receipt, 1).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	receiptValid := err == nil && !receipt.PublishedAt.After(now.Add(5*time.Second)) && now.Sub(receipt.PublishedAt) <= 3*time.Minute
	byID := map[string]RoutingInstanceHeartbeat{}
	expectedIDs := map[string]bool{}
	for _, i := range result.Instances {
		byID[i.ID] = i
	}
	for _, id := range p.Expected {
		expectedIDs[id] = true
	}
	for _, id := range p.Expected {
		m := RoutingFleetMember{ID: id, State: "missing"}
		if i, ok := byID[id]; ok {
			switch {
			case i.LastSeen.After(now.Add(5*time.Second)) || i.LoadedAt.After(now.Add(5*time.Second)):
				m.State = "clock_skew"
			case now.Sub(i.LastSeen) > time.Duration(p.HeartbeatSeconds)*time.Second:
				m.State = "stale"
			case i.LastError != "":
				m.State = "error"
			case !receiptValid:
				m.State = "receipt_unconfirmed"
			case i.Version != receipt.Version || i.Checksum != receipt.Checksum:
				m.State = "mismatch"
			case i.LoadedAt.IsZero() || i.LoadedAt.Before(receipt.PublishedAt):
				m.State = "load_unconfirmed"
			default:
				lag := max(int64(0), int64(i.LoadedAt.Sub(receipt.ReceivedAt).Seconds()))
				m.LoadLagSeconds = &lag
				m.State = "aligned"
				if lag > p.LoadLagSeconds {
					m.State = "load_late"
				}
			}
		}
		if m.State != "aligned" {
			result.Complete = false
		}
		result.Members = append(result.Members, m)
	}
	for _, i := range result.Instances {
		if !expectedIDs[i.ID] && !i.LastSeen.Before(now.Add(-time.Duration(p.HeartbeatSeconds)*time.Second)) {
			result.Unexpected = append(result.Unexpected, i.ID)
			result.Complete = false
		}
	}
	return result, nil
}
