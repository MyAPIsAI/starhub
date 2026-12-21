package model

import (
	"testing"
	"time"

	"starhub/setting"
)

func TestPlazaQualityCompletedHoursAndHistoricalGroupIsolation(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	channel := addChannel(t, "quality", "default,premium", "vendor/model,other", 0, 1, 1)
	other := addChannel(t, "other", "premium", "vendor/model", 0, 1, 1)
	now := time.Date(2026, 12, 21, 12, 30, 0, 0, time.UTC)
	day := time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC)
	name := "vendor/model"
	rows := []Log{
		{Status: 1, CreatedAt: day.Add(3 * time.Hour).Unix()},
		{Status: 2, CreatedAt: day.Add(3*time.Hour + time.Minute).Unix()},
		{Status: 2, ResponseCompleted: true, FailureStage: "billing", CreatedAt: day.Add(4 * time.Hour).Unix()},
		{Status: 1, CreatedAt: now.Unix()},
		{Status: 1, CreatedAt: day.Add(-time.Second).Unix()},
		{Status: 1, CreatedAt: day.Add(24 * time.Hour).Unix()},
		{Status: 3, CreatedAt: day.Unix()},
		{Status: 2, RequestObserved: true, UpstreamAttempts: 0, CreatedAt: day.Unix()},
		{Status: 2, RequestObserved: true, UpstreamAttempts: 1, FailureStage: "billing", CreatedAt: day.Unix()},
	}
	for _, row := range rows {
		row.ChannelID, row.Model, row.RequestGroup = channel.ID, name, "default"
		if err := DB.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, row := range []Log{
		{ChannelID: channel.ID, Model: name, RequestGroup: "premium"},
		{ChannelID: channel.ID, Model: name, RequestGroup: ""},
		{ChannelID: other.ID, Model: name, RequestGroup: "default"},
		{ChannelID: channel.ID, Model: "other", RequestGroup: "default"},
	} {
		row.CreatedAt, row.Status = day.Unix(), 1
		if err := DB.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	view, err := ReadPlazaQualityDay(t.Context(), name, "default", day, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Hours) != 24 || view.Overall.TotalRequests != 3 || view.Overall.SuccessCount != 2 || view.Hours[3].SuccessRate == nil || *view.Hours[3].SuccessRate != .5 {
		t.Fatalf("wrong hourly scope: %+v", view)
	}
	for i, hour := range view.Hours {
		if hour.From != day.Add(time.Duration(i)*time.Hour).Unix() || hour.Until != hour.From+3600 || hour.Completed != (i < 12) {
			t.Fatalf("wrong boundary at %d: %+v", i, hour)
		}
		if (i != 3 && i != 4) && (hour.SuccessRate != nil || hour.TotalRequests != 0) {
			t.Fatalf("invented samples: %+v", hour)
		}
	}
	premium, err := ReadPlazaQualityDay(t.Context(), name, "premium", day, now)
	if err != nil || premium.Overall.TotalRequests != 1 {
		t.Fatalf("group mixed: %+v %v", premium, err)
	}
	past, err := ReadPlazaQualityDay(t.Context(), name, "default", day.AddDate(0, 0, -1), now)
	if err != nil || !past.Hours[23].Completed || past.Hours[23].TotalRequests != 1 {
		t.Fatalf("past boundary lost: %+v %v", past, err)
	}
	if err := DB.Migrator().DropTable(&Log{}); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadPlazaQualityDay(t.Context(), name, "default", day, now); err == nil {
		t.Fatal("read failure silently became no data")
	}
}
