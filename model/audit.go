package model

import (
	"context"
	"errors"
	"math"
	"strconv"
	"strings"

	"gorm.io/gorm"
)

// AuditLog records a sensitive (admin write) operation for later review.
// The audit middleware writes one row per matching request after the
// handler returns, regardless of the response status.
type AuditLog struct {
	ActorRole *int               `json:"actor_role,omitempty"`
	Changes   []AuditFieldChange `gorm:"serializer:json;type:text" json:"changes,omitempty"`
	Reason    string             `gorm:"size:512;not null;default:''" json:"reason,omitempty"`
	ID        int64              `gorm:"primaryKey;autoIncrement" json:"id"`
	UserID    int64              `gorm:"index;not null;default:0" json:"user_id"`
	Username  string             `gorm:"size:64;not null;default:''" json:"username"`
	Method    string             `gorm:"size:8;not null;default:''" json:"method"`
	Path      string             `gorm:"size:256;not null;default:''" json:"path"`
	Status    int                `gorm:"not null;default:0" json:"status"`
	IP        string             `gorm:"size:64;not null;default:''" json:"ip"`
	RequestID string             `gorm:"size:64;not null;default:''" json:"request_id"`
	CreatedAt int64              `gorm:"index;autoCreateTime" json:"created_at"`
}

type AuditFieldChange struct {
	Field  string  `json:"field"`
	Before *string `json:"before"`
	After  *string `json:"after"`
}

func InsertAuditLog(entry *AuditLog) error {
	return DB.Create(entry).Error
}

func ListAuditLogs(page, pageSize int64) ([]AuditLog, int64, error) {
	return ListAuditLogsFiltered(context.Background(), page, pageSize, AuditFilter{})
}

type AuditFilter struct {
	Search string
	Method string
	Actor  string
	Since  int64
}

// AuditFilterOptions contains identities recorded in logs, not current account roles.
type AuditFilterOptions struct {
	Actors        []string `json:"actors"`
	Methods       []string `json:"methods"`
	ActorsLimited bool     `json:"actors_limited"`
}

func ListAuditFilterOptions(ctx context.Context) (*AuditFilterOptions, error) {
	result := &AuditFilterOptions{Actors: []string{}, Methods: []string{}}
	if err := DB.WithContext(ctx).Model(&AuditLog{}).Where("username <> ?", "").Select("username").Group("username").Order("MAX(id) DESC").Limit(201).Pluck("username", &result.Actors).Error; err != nil {
		return nil, err
	}
	if len(result.Actors) > 200 {
		result.ActorsLimited = true
		result.Actors = result.Actors[:200]
	}
	if err := DB.WithContext(ctx).Model(&AuditLog{}).Where("method <> ?", "").Distinct("method").Order("method").Pluck("method", &result.Methods).Error; err != nil {
		return nil, err
	}
	return result, nil
}

func applyAuditFilter(q *gorm.DB, filter AuditFilter) *gorm.DB {
	if filter.Method != "" {
		q = q.Where("method = ?", filter.Method)
	}
	if filter.Actor != "" {
		q = q.Where("username = ?", filter.Actor)
	}
	if filter.Since > 0 {
		q = q.Where("created_at >= ?", filter.Since)
	}
	if search := strings.TrimSpace(filter.Search); search != "" {
		// Escape LIKE wildcards so user input always represents a literal substring.
		escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(search))
		pattern := "%" + escaped + "%"
		clause := "(LOWER(username) LIKE ? ESCAPE '!' OR LOWER(method) LIKE ? ESCAPE '!' OR LOWER(path) LIKE ? ESCAPE '!' OR LOWER(reason) LIKE ? ESCAPE '!' OR LOWER(ip) LIKE ? ESCAPE '!')"
		args := []any{pattern, pattern, pattern, pattern, pattern}
		if id, err := strconv.ParseInt(search, 10, 64); err == nil && id >= 0 {
			clause = strings.TrimSuffix(clause, ")") + " OR user_id = ?)"
			args = append(args, id)
		}
		q = q.Where(clause, args...)
	}
	return q
}

func ListAuditLogsFiltered(ctx context.Context, page, pageSize int64, filter AuditFilter) ([]AuditLog, int64, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 10
	}
	if pageSize > 100 {
		pageSize = 100
	}
	if page-1 > math.MaxInt64/pageSize {
		return nil, 0, errors.New("audit page offset overflow")
	}
	q := applyAuditFilter(DB.WithContext(ctx).Model(&AuditLog{}), filter)
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var logs []AuditLog
	err := q.Order("id DESC").Limit(int(pageSize)).Offset(int((page - 1) * pageSize)).Find(&logs).Error
	return logs, total, err
}
