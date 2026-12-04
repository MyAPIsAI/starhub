package model

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"starhub/internal/hardfailure"
)

func TestHardFailureAlertEpisodeAndOutboxAreAtomic(t *testing.T) {
	if err := InitDB(filepath.Join(t.TempDir(), "alert.db")); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = CloseDB() })
	now := time.Now().Add(-time.Second).UnixMilli()
	a := hardfailure.Alert{Contract: hardfailure.Contract, Identity: hardfailure.Identity{Source: "talen", Node: "node", ResourceKey: "1:m", EndpointGeneration: "g", RecoveryEpoch: 1, PolicyFingerprint: "p"}, EpisodeID: uuid.NewString(), ContinuityID: uuid.NewString(), Rule: hardfailure.Rule{Failures: 2, WindowSeconds: 60}, Sequence: 1, Kind: "raised", FirstFailureAt: now, RaisedAt: now + 1, ObservedAt: now + 1}
	a.EventID, a.RuleFingerprint = hardfailure.EventID(a.EpisodeID, 1), a.Rule.Fingerprint()
	a.Evidence = []hardfailure.Proof{{AttemptID: uuid.NewString(), StartedAt: now - 1, EndedAt: now, Status: 503}, {AttemptID: uuid.NewString(), StartedAt: now, EndedAt: now + 1, Status: 504}}
	name := "test:reject_alert"
	if err := DB.Callback().Create().Before("gorm:create").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table == "hard_failure_alert_outboxes" {
			tx.AddError(errors.New("injected alert write failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	if SaveHardFailureAlert(context.Background(), a) == nil {
		t.Fatal("missing injected failure")
	}
	DB.Callback().Create().Remove(name)
	var n int64
	DB.Model(&HardFailureAlertState{}).Count(&n)
	if n != 0 {
		t.Fatal("partial episode committed")
	}
	if err := SaveHardFailureAlert(context.Background(), a); err != nil {
		t.Fatal(err)
	}
	if err := SaveHardFailureAlert(context.Background(), a); err != nil {
		t.Fatal(err)
	}
	loaded, err := LoadActiveHardFailureAlerts(context.Background())
	if err != nil || len(loaded) != 1 || loaded[0].EpisodeID != a.EpisodeID {
		t.Fatal(loaded, err)
	}
	a.Kind, a.Sequence, a.EventID = "recovered", 2, hardfailure.EventID(a.EpisodeID, 2)
	a.ObservedAt = now + 3
	a.Evidence = []hardfailure.Proof{{AttemptID: uuid.NewString(), StartedAt: now + 2, EndedAt: now + 3, Status: 200}}
	if err := SaveHardFailureAlert(context.Background(), a); err != nil {
		t.Fatal(err)
	}
	loaded, err = LoadActiveHardFailureAlerts(context.Background())
	if err != nil || len(loaded) != 0 {
		t.Fatal(loaded, err)
	}
	DB.Model(&HardFailureAlertOutbox{}).Count(&n)
	if n != 2 {
		t.Fatal("duplicate or missing immutable events", n)
	}
}
