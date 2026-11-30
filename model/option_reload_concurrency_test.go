package model

import (
	"encoding/json"
	"errors"
	"testing"

	"gorm.io/gorm"
	"starhub/setting"
)

func TestOptionReloadCannotBackfillOverNewerPricing(t *testing.T) {
	groupConfigurationDB(t)
	// An older map requires a compatibility backfill after it is applied.
	if err := UpsertOption(setting.OptionKeyModelRatio, `{"old-model":2}`); err != nil {
		t.Fatal(err)
	}
	reads, advanced := 0, false
	var writerErr error
	DB.Callback().Query().After("gorm:query").Register("reload-test:concurrent-write", func(tx *gorm.DB) {
		if tx.Statement.Table != "option_revisions" || advanced {
			return
		}
		reads++
		if reads == 2 {
			advanced = true
			// Commit after the last optimistic read but before applying/backfilling.
			_, writerErr = SaveOption(setting.OptionKeyModelRatio, `{"new-model":7}`, 1)
		}
	})
	err := LoadOptionsToSettings()
	DB.Callback().Query().Remove("reload-test:concurrent-write")
	if writerErr != nil || !advanced || !errors.Is(err, ErrOptionVersionConflict) {
		t.Fatalf("concurrent update: advanced=%v writer=%v reload=%v", advanced, writerErr, err)
	}
	raw, _, err := GetOption(setting.OptionKeyModelRatio)
	if err != nil {
		t.Fatal(err)
	}
	var stored map[string]float64
	if err := json.Unmarshal([]byte(raw), &stored); err != nil {
		t.Fatal(err)
	}
	if stored["new-model"] != 7 {
		t.Fatalf("backfill overwrote new prices: %s", raw)
	}
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	if setting.ModelRatioValue("new-model") != 7 {
		t.Fatal("retry did not apply current prices")
	}
}
