package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"starhub/internal/hardfailure"
	"starhub/model"
)

var hardFailureDeliveryMu sync.Mutex

func postHardFailureAlert(ctx context.Context, raw string, a hardfailure.Alert) (string, error) {
	base := strings.TrimRight(os.Getenv("RESOURCE_CATALOG_NOTIFY_URL"), "/")
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("invalid resource platform URL")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+hardfailure.Path, bytes.NewBufferString(raw))
	if err != nil {
		return "", errors.New("invalid hard failure alert request")
	}
	token := strings.TrimSpace(os.Getenv("METRIC_AUTHORIZATION"))
	if token == "" {
		return "", errors.New("hard failure alert service credential missing")
	}
	if !strings.HasPrefix(token, "Bearer ") {
		token = "Bearer " + token
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", token)
	req.Header.Set("X-Protection-Node", a.Node)
	response, err := resourceHTTPClient.Do(req)
	if err != nil {
		return "", errors.New("resource platform transport failed")
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return "", resourceResponseError(response)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, 8193))
	var ack hardfailure.Ack
	if err != nil || len(body) > 8192 || json.Unmarshal(body, &ack) != nil || ack.EventID != a.EventID || !ack.Accepted {
		return "", errors.New("hard failure alert acknowledgement mismatch")
	}
	switch ack.Disposition {
	case "recorded", "duplicate", "superseded", "stale", "rule_mismatch", "expired":
		return ack.Disposition, nil
	}
	return "", errors.New("hard failure alert acknowledgement disposition unknown")
}

func DeliverHardFailureAlertsOnce(ctx context.Context) error {
	mode, err := hardfailure.Mode(os.Getenv)
	if err != nil {
		return err
	}
	if mode != "threshold" {
		return nil
	}
	if !hardFailureDeliveryMu.TryLock() {
		return nil
	}
	defer hardFailureDeliveryMu.Unlock()
	var rows []model.HardFailureAlertOutbox
	if err := model.DB.WithContext(ctx).Where("delivered_at = 0 AND next_attempt_at <= ?", time.Now().Unix()).Order("created_at,id").Limit(16).Find(&rows).Error; err != nil {
		return err
	}
	deadline := time.Now().Add(time.Second)
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil || time.Now().After(deadline) {
			break
		}
		a, err := decodeHardFailureAlert(row.Payload)
		digest := sha256.Sum256([]byte(row.Payload))
		var disposition string
		if hex.EncodeToString(digest[:]) != row.Digest {
			err = errors.New("hard failure alert digest mismatch")
		}
		if err != nil {
			err = errors.New("invalid hard failure alert journal")
		} else {
			disposition, err = postHardFailureAlert(ctx, row.Payload, a)
		}
		updates := map[string]any{"attempts": row.Attempts + 1, "last_error": "", "next_attempt_at": 0, "delivered_at": time.Now().Unix(), "disposition": disposition}
		if err != nil {
			updates["last_error"], updates["delivered_at"] = err.Error(), 0
			updates["next_attempt_at"] = time.Now().Add(model.ResourceEventRetryDelay(row.Attempts + 1)).Unix()
			failures = append(failures, err)
		}
		receipt, cancel := context.WithTimeout(context.WithoutCancel(ctx), model.ProductionDatabaseTimeout())
		dbErr := model.DB.WithContext(receipt).Model(&model.HardFailureAlertOutbox{}).Where("id = ? AND delivered_at = 0", row.ID).Updates(updates).Error
		cancel()
		if dbErr != nil {
			return errors.Join(append(failures, dbErr)...)
		}
	}
	return errors.Join(failures...)
}

func RunHardFailureAlertDelivery(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	cleanupAt := time.Time{}
	for {
		mode, err := hardfailure.Mode(os.Getenv)
		if err == nil && mode == "threshold" {
			started := time.Now()
			err := DeliverHardFailureAlertsOnce(ctx)
			hardFailureDeliveryStatus.finish(started, err)
			if time.Now().After(cleanupAt) {
				cutoff := time.Now().Add(-7 * 24 * time.Hour).Unix()
				prune, cancel := context.WithTimeout(ctx, model.ProductionDatabaseTimeout())
				_ = model.DB.WithContext(prune).Where("delivered_at > 0 AND delivered_at < ?", cutoff).Delete(&model.HardFailureAlertOutbox{}).Error
				_ = model.DB.WithContext(prune).Where("active = ? AND updated_at < ?", false, cutoff).Delete(&model.HardFailureAlertState{}).Error
				cancel()
				cleanupAt = time.Now().Add(time.Minute)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

var hardFailureDeliveryStatus productionOperation

var hardFailureAlertCounts = struct {
	sync.Mutex
	expires                 time.Time
	pending, oldest, failed int64
}{}

func fillHardFailureAlertCounts(h *HardFailureAlertHealth) {
	if h.Mode != "threshold" || model.DB == nil {
		return
	}
	hardFailureAlertCounts.Lock()
	defer hardFailureAlertCounts.Unlock()
	if time.Now().After(hardFailureAlertCounts.expires) {
		ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
		defer cancel()
		var sums struct{ Pending, Oldest, Failed int64 }
		if err := model.DB.WithContext(ctx).Model(&model.HardFailureAlertOutbox{}).Where("delivered_at = 0").Select("COUNT(*) AS pending, COALESCE(MIN(created_at),0) AS oldest, COALESCE(SUM(CASE WHEN last_error <> '' THEN 1 ELSE 0 END),0) AS failed").Scan(&sums).Error; err != nil {
			h.Error = "hard failure alert storage unavailable"
			return
		}
		hardFailureAlertCounts.pending, hardFailureAlertCounts.oldest, hardFailureAlertCounts.failed = sums.Pending, sums.Oldest, sums.Failed
		hardFailureAlertCounts.expires = time.Now().Add(5 * time.Second)
	}
	h.Pending, h.OldestPendingAt, h.Failed = hardFailureAlertCounts.pending, hardFailureAlertCounts.oldest, hardFailureAlertCounts.failed
}
