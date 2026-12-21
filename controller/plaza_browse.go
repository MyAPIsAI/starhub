package controller

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"

	"starhub/common"
	"starhub/model"
	"starhub/setting"
)

// Browsing another allowed group changes the quote context, never the account.
func plazaBrowseScope(w http.ResponseWriter, r *http.Request) (group, userGroup string, userID int64, ok bool) {
	userGroup, userID = plazaSession(r)
	group = userGroup
	if requested := strings.TrimSpace(r.URL.Query().Get("group")); requested != "" {
		if len(requested) > 64 {
			common.ApiError(w, 400, "invalid browsing group")
			return
		}
		access, err := model.ServiceGroupAccess(r.Context(), []string{requested}, userID)
		if err != nil {
			common.ApiError(w, 500, "browsing group unavailable")
			return
		}
		if !setting.ContainsGroupRatio(requested) || !access[requested] {
			common.ApiError(w, 403, "browsing group unavailable")
			return
		}
		group = requested
	}
	return group, userGroup, userID, true
}

type plazaBrowseGroup struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func plazaBrowseGroups(ctx context.Context, userID int64) ([]plazaBrowseGroup, error) {
	raw, err := setting.SnapshotRatio(setting.OptionKeyGroupRatio)
	if err != nil {
		return nil, err
	}
	var ratios map[string]float64
	if err = json.Unmarshal([]byte(raw), &ratios); err != nil {
		return nil, err
	}
	keys := make([]string, 0, len(ratios))
	for key := range ratios {
		keys = append(keys, key)
	}
	access, err := model.ServiceGroupAccess(ctx, keys, userID)
	if err != nil {
		return nil, err
	}
	rows, err := model.ListServiceGroups()
	if err != nil {
		return nil, err
	}
	names := map[string]string{}
	for _, row := range rows {
		names[row.GroupID] = row.Name
	}
	result := []plazaBrowseGroup{}
	sort.Strings(keys)
	for _, key := range keys {
		if access[key] {
			result = append(result, plazaBrowseGroup{ID: key, Name: firstNonEmpty(names[key], key)})
		}
	}
	return result, nil
}

type plazaModalitySnapshot struct {
	ModelType     string
	Input, Output []string
}

// Only current, accepted type observations that still match the published type
// can supply display modalities. Pending/stale/conflicting snapshots stay unknown.
func plazaPublishedModalities(ctx context.Context) (map[string]plazaModalitySnapshot, error) {
	var rows []model.ModelEnrichment
	err := model.DB.WithContext(ctx).Select("model, provider, official_model, type_status, snapshot").Where("type_status IN ?", []string{"complete", "manual"}).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	result := map[string]plazaModalitySnapshot{}
	for _, row := range rows {
		if len(row.Snapshot) > 128000 {
			continue
		}
		var data model.OfficialModelData
		if json.Unmarshal([]byte(row.Snapshot), &data) != nil || data.TypeError != "" || data.Provider != row.Provider || data.ID != row.OfficialModel || model.ValidateOfficialModelData(&data) != nil {
			continue
		}
		at, err := time.Parse(time.RFC3339, data.TypeRetrievedAt)
		if err != nil || at.Before(time.Now().Add(-30*24*time.Hour)) {
			continue
		}
		result[row.Model] = plazaModalitySnapshot{ModelType: data.ModelType, Input: data.InputModalities, Output: data.OutputModalities}
	}
	return result, nil
}
