package controller

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"starhub/common"
	"starhub/metric"
	"starhub/model"
	"starhub/service"
)

func ReceiveRoutingSnapshot(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Snapshot model.RouteSnapshot `json:"route_snapshot"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20))
	if err := decoder.Decode(&body); err != nil {
		common.ApiError(w, 400, "invalid routing snapshot body")
		return
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		common.ApiError(w, 400, "unexpected trailing snapshot data")
		return
	}
	if err := model.ApplyRoutingSnapshot(body.Snapshot, time.Now()); err != nil {
		common.ApiError(w, 409, err.Error())
		return
	}
	common.WriteJSON(w, http.StatusOK, map[string]any{"success": true, "protection_receipt": map[string]any{
		"snapshot_version": body.Snapshot.SnapshotVersion, "checksum": body.Snapshot.Checksum, "applied": true, "shared": true,
		"scope": "database_and_serving_process", "instance_id": model.RoutingNodeID(), "fleet_loaded": false,
	}})
}

func ReceiveResourceDirectory(w http.ResponseWriter, r *http.Request) {
	var push model.ResourceDirectoryPush
	if !decodeResourceBody(w, r, &push) {
		return
	}
	receipt, duplicate, err := model.ApplyResourceDirectory(r.Context(), push, time.Now())
	if err != nil {
		writeResourceResult(w, nil, err)
		return
	}
	common.ApiSuccess(w, map[string]any{"receipt": receipt, "duplicate": duplicate, "published": false})
}

func ResourceRoutingPolicy(w http.ResponseWriter, r *http.Request) {
	if !common.IsAdminRole(requestRole(r)) {
		common.ApiError(w, 403, "administrator required")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	group := r.PathValue("group")
	if r.Method == http.MethodPut {
		var input struct {
			model.RoutingGroupPolicy
			ExpectedRevision *int64 `json:"expected_revision"`
			ExpectedGroupID  *int64 `json:"expected_group_id"`
		}
		if !decodeResourceBody(w, r, &input) {
			return
		}
		if input.ExpectedRevision == nil || input.ExpectedGroupID == nil {
			common.ApiError(w, 400, "expected_revision and expected_group_id are required")
			return
		}
		input.GroupID = group
		p, err := model.SaveRoutingGroupPolicyIfRevision(r.Context(), input.RoutingGroupPolicy, *input.ExpectedGroupID, *input.ExpectedRevision)
		if err != nil {
			status := 400
			if errors.Is(err, model.ErrGroupRoutingConflict) {
				status = 409
			}
			common.ApiError(w, status, err.Error())
			return
		}
		common.ApiSuccess(w, p)
		return
	}
	p, err := model.GetRoutingGroupPolicy(group)
	if err != nil {
		common.ApiError(w, 500, "routing policy unavailable")
		return
	}
	common.ApiSuccess(w, p)
}

func ResourceRoutingStatus(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api/resource/routing-status" && requestRole(r) != common.RoleAdmin && requestRole(r) != common.RoleRoot {
		common.ApiError(w, http.StatusForbidden, "admin role required")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	syncStatus, err := model.RoutingSynchronizationStatus(r.Context(), time.Now())
	if err != nil {
		common.ApiError(w, 500, "routing synchronization status unavailable")
		return
	}
	if r.URL.Path == "/api/metric/routing/policy-status" {
		common.ApiSuccess(w, map[string]any{"instances": []any{model.RoutingPolicyInstanceStatus(time.Now())}, "synchronization": syncStatus, "error": ""})
		return
	}
	version, age, ready := model.RoutingSnapshotStatus()
	var states []model.LocalRoutingState
	if err := model.DB.Order("resource_key").Find(&states).Error; err != nil {
		common.ApiError(w, 500, "routing state unavailable")
		return
	}
	var events []model.ResourceEventOutbox
	if err := model.DB.Order("created_at DESC").Limit(100).Find(&events).Error; err != nil {
		common.ApiError(w, 500, "event state unavailable")
		return
	}
	var observations []model.ResourceObservationWork
	if err := model.DB.Omit("task", "result").Order("created_at DESC").Limit(100).Find(&observations).Error; err != nil {
		common.ApiError(w, 500, "observation state unavailable")
		return
	}
	var pending int64
	if err := model.DB.Model(&model.ResourceEventOutbox{}).Where("delivered_at = 0").Count(&pending).Error; err != nil {
		common.ApiError(w, 500, "event count unavailable")
		return
	}
	delivery, err := model.ReadRoutingFailureDelivery(r.Context(), time.Now())
	if err != nil {
		common.ApiError(w, 500, "routing failure delivery status unavailable")
		return
	}
	common.ApiSuccess(w, map[string]any{"instance_id": model.RoutingNodeID(), "snapshot_version": version, "snapshot_age_seconds": max(0, int64(age.Seconds())), "ready": ready, "fallback": ready && age > 3*time.Minute, "local_states": states, "events": events, "pending_events": pending, "failure_delivery": delivery, "observations": observations, "storage": model.CurrentDialect(), "scope": "single_instance", "synchronization": syncStatus, "loaded_snapshot": model.ObserveLoadedRoutingSnapshot(states, time.Now())})
}

func ResourcePlatformMetrics(w http.ResponseWriter, r *http.Request) {
	byModel := strings.Contains(r.URL.Path, "/model/")
	quarter := strings.HasSuffix(r.URL.Path, "/mysql")
	now := time.Now()
	start, end := now.Add(-24*time.Hour).Unix(), now.Unix()
	if !quarter && !strings.HasSuffix(r.URL.Path, "/attempts") {
		_, explicitStart := r.URL.Query()["start_timestamp"]
		_, explicitEnd := r.URL.Query()["end_timestamp"]
		raw, hasMinutes := r.URL.Query()["minutes"]
		if hasMinutes && (explicitStart || explicitEnd || len(raw) != 1) {
			common.ApiError(w, 400, "minutes cannot be combined with an explicit time range")
			return
		}
		if hasMinutes || (!explicitStart && !explicitEnd) {
			minutes := 15
			if hasMinutes {
				var err error
				minutes, err = strconv.Atoi(raw[0])
				if err != nil || minutes < 1 || minutes > 126 {
					common.ApiError(w, 400, "minutes must be between 1 and 126")
					return
				}
			}
			end = now.Unix() / 60 * 60
			start = end - int64(minutes-1)*60
		}
	}
	for key, target := range map[string]*int64{"start_timestamp": &start, "end_timestamp": &end} {
		if raw := r.URL.Query().Get(key); raw != "" {
			v, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || v < 0 {
				common.ApiError(w, 400, "invalid metric time range")
				return
			}
			*target = v
		}
	}
	if end < start {
		common.ApiError(w, 400, "invalid metric time range")
		return
	}
	if strings.HasSuffix(r.URL.Path, "/attempts") {
		page, size := 1, 100
		for key, target := range map[string]*int{"page": &page, "page_size": &size} {
			if raw := r.URL.Query().Get(key); raw != "" {
				v, e := strconv.Atoi(raw)
				if e != nil || v < 1 || v > 1000000 || key == "page_size" && v > 1000 {
					common.ApiError(w, 400, "invalid attempt page")
					return
				}
				*target = v
			}
		}
		cursor := r.URL.Query().Get("cursor")
		if cursor != "" && page != 1 || (page-1)*size > 100000 {
			common.ApiError(w, 400, "use a cursor for deep attempt pages")
			return
		}
		lower := max(start/60*60, now.Add(-24*time.Hour).Unix()/60*60)
		var rows []model.ProductionAttemptRecord
		var next string
		var err error
		if page == 1 {
			rows, next, err = model.ReadProductionAttemptPageContext(r.Context(), lower, end/60*60, cursor, size)
		} else {
			rows, err = model.ReadProductionAttemptsContext(r.Context(), lower, end/60*60, page, size)
		}
		if err == model.ErrProductionCursor {
			common.ApiError(w, 400, "invalid attempt cursor")
			return
		}
		if err != nil {
			common.ApiError(w, 500, "attempt journal unavailable")
			return
		}
		items := []json.RawMessage{}
		for _, row := range rows {
			if !json.Valid([]byte(row.Payload)) {
				common.ApiError(w, 500, "corrupt attempt journal")
				return
			}
			items = append(items, json.RawMessage(row.Payload))
		}
		common.ApiSuccess(w, map[string]any{"schema": "attempt-metadata-v1", "page": page, "page_size": size, "items": items, "next_cursor": next, "retention_hours": 24, "max_retained_attempts": 100000, "sealed_minutes_only": true})
		return
	}
	if byModel && !quarter {
		inputCap := 2000
		if raw := r.URL.Query().Get("ttft_input_cap_tokens"); raw != "" {
			value, err := strconv.Atoi(raw)
			if err != nil || value < 1 || value > 1048576 {
				common.ApiError(w, 400, "invalid TTFT input scope")
				return
			}
			inputCap = value
		}
		buckets, err := service.ProductionMetricBucketsScopeContext(r.Context(), start, end, time.Now(), inputCap)
		if err != nil {
			common.ApiError(w, 500, "production metrics unavailable")
			return
		}
		common.ApiSuccess(w, map[string]any{"buckets": buckets})
		return
	}
	if quarter {
		rows, coverage, err := service.ProductionQuarterMetricsContext(r.Context(), byModel, start, end, now)
		if err != nil {
			common.ApiError(w, 500, "production history unavailable")
			return
		}
		page, size := 1, 100
		for key, target := range map[string]*int{"page": &page, "page_size": &size} {
			if raw := r.URL.Query().Get(key); raw != "" {
				v, err := strconv.Atoi(raw)
				if err != nil || v < 1 || v > 1000000 {
					common.ApiError(w, 400, "invalid pagination")
					return
				}
				*target = v
			}
		}
		size = min(size, 1000)
		from := min(len(rows), (page-1)*size)
		to := min(len(rows), from+size)
		common.ApiSuccess(w, map[string]any{"page": page, "page_size": size, "total": len(rows), "items": rows[from:to], "coverage": coverage, "storage": model.CurrentDialect()})
		return
	}
	rows := metric.PlatformMetricRows(byModel, false, start, end)
	if !byModel {
		requests, attempts := metric.InflightCounts()
		common.ApiSuccess(w, map[string]any{"buckets": rows, "pending_count": attempts, "active_requests": requests, "pending_scope": "inflight_upstream_attempts"})
		return
	}
	buckets := []map[string]any{}
	for i := 0; i < len(rows); {
		j := i + 1
		for j < len(rows) && rows[j].Minute == rows[i].Minute {
			j++
		}
		buckets = append(buckets, map[string]any{"key": rows[i].Key, "minute": rows[i].Minute, "models": rows[i:j]})
		i = j
	}
	common.ApiSuccess(w, map[string]any{"buckets": buckets})
}

// ResourcePlatformProbe intentionally avoids ApplyProbeResult: observation
// traffic cannot modify customer billing, affinity, or production metrics.
func ResourcePlatformProbe(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ch, err := model.GetChannelByID(id)
	if err != nil {
		common.ApiError(w, 404, "channel not found")
		return
	}
	name := r.URL.Query().Get("model")
	if name == "" || !modelInList(name, model.SplitList(ch.Models)) {
		common.ApiError(w, 400, "model does not belong to channel")
		return
	}
	result := service.ProbeChannel(r.Context(), ch, name)
	common.ApiSuccess(w, map[string]any{"success": result.OK, "ok": result.OK, "time": float64(result.ElapsedMs) / 1000, "elapsed_ms": result.ElapsedMs, "status": result.HTTPStatus})
}

func ResourcePlatformAppendChannelModel(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var body struct {
		Model string `json:"model"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&body); err != nil {
		common.ApiError(w, http.StatusBadRequest, "invalid channel model body")
		return
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		common.ApiError(w, http.StatusBadRequest, "unexpected trailing channel model data")
		return
	}
	added, err := model.AppendChannelModel(id, body.Model)
	if errors.Is(err, model.ErrChannelNotFound) {
		common.ApiError(w, http.StatusNotFound, "channel not found")
		return
	}
	if errors.Is(err, model.ErrResourceGatewayManagedChannel) {
		common.ApiError(w, http.StatusConflict, err.Error())
		return
	}
	if errors.Is(err, model.ErrInvalidChannelModel) {
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, model.ErrTaskPluginConfiguration) {
			status = http.StatusBadRequest
		}
		common.ApiError(w, status, err.Error())
		return
	}
	common.ApiSuccess(w, map[string]any{"channel_id": id, "model": strings.TrimSpace(body.Model), "added": added})
}

func ResourcePlatformCatalog(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api/channel/models/changes" {
		since, err := strconv.ParseInt(r.URL.Query().Get("since_revision"), 10, 64)
		if err != nil || since < 0 {
			common.ApiError(w, 400, "invalid since_revision")
			return
		}
		catalog, changes, err := model.PlatformCatalogChanges(since)
		if errors.Is(err, model.ErrCatalogRevisionExpired) {
			common.ApiError(w, 409, err.Error())
			return
		}
		if err != nil {
			common.ApiError(w, 500, "catalog read failed")
			return
		}
		common.ApiSuccess(w, map[string]any{"from_revision": since, "revision": catalog.Revision, "items": changes})
		return
	}
	catalog, err := model.ReadPlatformCatalog()
	if err != nil {
		common.ApiError(w, 500, "catalog read failed")
		return
	}
	if r.URL.Path == "/api/channel/catalog/version" {
		common.ApiSuccess(w, map[string]any{"revision": catalog.Revision, "updated_at": catalog.UpdatedAt})
		return
	}
	common.ApiSuccess(w, catalog)
}

func RotateResourceCredential(w http.ResponseWriter, r *http.Request) {
	if requestRole(r) != common.RoleRoot {
		common.ApiError(w, http.StatusForbidden, "root role required")
		return
	}
	var body struct {
		Token    string `json:"token"`
		Disabled bool   `json:"disabled"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if err := model.RotateResourceCredential(body.Token, body.Disabled, time.Now()); err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	common.ApiSuccess(w, map[string]any{"disabled": body.Disabled, "overlap_seconds": 600})
}
