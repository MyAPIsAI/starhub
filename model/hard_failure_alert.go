package model

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"sync"
	"time"

	"gorm.io/gorm"
	"starhub/internal/hardfailure"
)

type HardFailureAlertState struct {
	ID        string `gorm:"primaryKey;size:64"`
	EpisodeID string `gorm:"size:36"`
	Active    bool   `gorm:"index"`
	Payload   string `gorm:"type:text"`
	UpdatedAt int64
}

type HardFailureAlertOutbox struct {
	ID            string `gorm:"primaryKey;size:64" json:"event_id"`
	EpisodeID     string `gorm:"size:36;index" json:"episode_id"`
	Sequence      int    `json:"sequence"`
	Payload       string `gorm:"type:text" json:"-"`
	Digest        string `gorm:"size:64" json:"-"`
	PayloadBytes  int64  `json:"-"`
	CreatedAt     int64  `json:"created_at"`
	Attempts      int    `json:"attempts"`
	NextAttemptAt int64  `json:"next_attempt_at"`
	DeliveredAt   int64  `gorm:"index" json:"delivered_at"`
	LastError     string `json:"last_error"`
	Disposition   string `json:"disposition"`
}

// The episode and its immutable delivery record commit together.
func SaveHardFailureAlert(ctx context.Context, alert hardfailure.Alert) error {
	if err := alert.Validate(time.Now()); err != nil {
		return err
	}
	raw, err := json.Marshal(alert)
	if err != nil || len(raw) > hardfailure.MaxPayload {
		return ErrProductionEvidence
	}
	h := sha256.Sum256(raw)
	digest := hex.EncodeToString(h[:])
	return productionTransaction(DB.WithContext(ctx), func(tx *gorm.DB) error {
		if err := lockRoutingWriter(tx); err != nil {
			return err
		}
		var old HardFailureAlertOutbox
		err := tx.First(&old, "id = ?", alert.EventID).Error
		if err == nil {
			if old.Digest != digest {
				return ErrProductionEvidence
			}
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var state HardFailureAlertState
		err = tx.First(&state, "id = ?", alert.Identity.Key()).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if alert.Kind == "raised" {
			if state.Active || state.EpisodeID == alert.EpisodeID {
				return ErrProductionEvidence
			}
		} else if !state.Active || state.EpisodeID != alert.EpisodeID {
			return ErrProductionEvidence
		}
		var budget struct{ Rows, Bytes int64 }
		if err := tx.Model(&HardFailureAlertOutbox{}).Where("delivered_at = 0").Select("COUNT(*) AS rows, COALESCE(SUM(payload_bytes),0) AS bytes").Scan(&budget).Error; err != nil {
			return err
		}
		if budget.Rows >= 10000 || budget.Bytes+int64(len(raw)) > 64<<20 {
			return errors.New("hard failure alert storage capacity exceeded")
		}
		row := HardFailureAlertOutbox{ID: alert.EventID, EpisodeID: alert.EpisodeID, Sequence: alert.Sequence, Payload: string(raw), Digest: digest, PayloadBytes: int64(len(raw)), CreatedAt: time.Now().Unix()}
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		return tx.Save(&HardFailureAlertState{ID: alert.Identity.Key(), EpisodeID: alert.EpisodeID, Active: alert.Kind == "raised", Payload: string(raw), UpdatedAt: time.Now().Unix()}).Error
	})
}

func LoadActiveHardFailureAlerts(ctx context.Context) ([]hardfailure.Alert, error) {
	var rows []HardFailureAlertState
	if err := DB.WithContext(ctx).Where("active = ?", true).Limit(8193).Find(&rows).Error; err != nil {
		return nil, err
	}
	if len(rows) > 8192 {
		return nil, errors.New("hard failure alert active state capacity exceeded")
	}
	alerts := make([]hardfailure.Alert, 0, len(rows))
	for _, row := range rows {
		var a hardfailure.Alert
		if json.Unmarshal([]byte(row.Payload), &a) != nil || a.Validate(time.Now()) != nil || a.Kind != "raised" || a.Identity.Key() != row.ID {
			return nil, ErrProductionEvidence
		}
		alerts = append(alerts, a)
	}
	return alerts, nil
}

var hardFailureIdentityCache = struct {
	sync.RWMutex
	snapshot *RouteSnapshot
	items    map[string]RouteItem
}{}

// Resolve identity from the loaded catalog even for ordinary local routing.
func HardFailureAlertIdentity(channel *Channel, name, source, node string) (hardfailure.Identity, bool) {
	if channel == nil {
		return hardfailure.Identity{}, false
	}
	generation := ChannelEndpointGeneration(channel)
	if channel.RuntimeRoute != nil {
		return hardFailureIdentity(channel.RuntimeRoute.Item, generation, source, node)
	}
	routingSnapshotState.RLock()
	defer routingSnapshotState.RUnlock()
	if routingSnapshotState.snapshot == nil {
		return hardfailure.Identity{}, false
	}
	key := strconv.FormatInt(channel.ID, 10) + "\x00" + name
	hardFailureIdentityCache.RLock()
	if hardFailureIdentityCache.snapshot == routingSnapshotState.snapshot {
		item := hardFailureIdentityCache.items[key]
		hardFailureIdentityCache.RUnlock()
		return hardFailureIdentity(item, generation, source, node)
	}
	hardFailureIdentityCache.RUnlock()
	hardFailureIdentityCache.Lock()
	defer hardFailureIdentityCache.Unlock()
	if hardFailureIdentityCache.snapshot != routingSnapshotState.snapshot {
		items := make(map[string]RouteItem, len(routingSnapshotState.items))
		ambiguous := map[string]bool{}
		for _, item := range routingSnapshotState.items {
			itemKey := item.ChannelID + "\x00" + item.ModelName
			if ambiguous[itemKey] {
				continue
			}
			if old, found := items[itemKey]; found && RoutingResourceKey(old) != RoutingResourceKey(item) {
				item.Protection = nil
				ambiguous[itemKey] = true
			}
			items[itemKey] = item
		}
		hardFailureIdentityCache.items, hardFailureIdentityCache.snapshot = items, routingSnapshotState.snapshot
	}
	return hardFailureIdentity(hardFailureIdentityCache.items[key], generation, source, node)
}

func hardFailureIdentity(item RouteItem, generation, source, node string) (hardfailure.Identity, bool) {
	if item.Protection == nil || item.Protection.EndpointGeneration != generation {
		return hardfailure.Identity{}, false
	}
	identity := hardfailure.Identity{Source: source, Node: node, ResourceKey: RoutingResourceKey(item), EndpointGeneration: generation, RecoveryEpoch: item.Protection.RecoveryEpoch, PolicyFingerprint: item.PolicyFingerprint}
	return identity, identity.Valid()
}
