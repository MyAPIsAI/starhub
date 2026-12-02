package model

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"net/url"
	"strings"
	"unicode"
)

var ErrRegionRuntimeConflict = errors.New("region runtime revision changed; reload and retry")

type RegionRuntimePolicy struct {
	ProfileID               string `gorm:"primaryKey;size:64" json:"profile_id"`
	Revision                int64  `json:"revision"`
	BrandName               string `gorm:"size:128" json:"brand_name"`
	BrandByline             string `gorm:"size:128" json:"brand_byline"`
	CanonicalOrigin         string `gorm:"size:256" json:"canonical_origin"`
	SessionTTLSeconds       int64  `json:"session_ttl_seconds"`
	CookieSameSite          string `gorm:"size:8" json:"cookie_same_site"`
	CookieSecureOnly        bool   `json:"cookie_secure_only"`
	BrowserContentAllowed   bool   `json:"browser_content_allowed"`
	BrowserRetentionSeconds int64  `json:"browser_retention_seconds"`
	ResponsesStorageAllowed bool   `json:"responses_storage_allowed"`
	AsyncContentAllowed     bool   `json:"async_content_allowed"`
}

func DefaultRegionRuntime(id string) RegionRuntimePolicy {
	return RegionRuntimePolicy{ProfileID: id, BrandName: "MyAPIs", BrandByline: "by Shine AI", SessionTTLSeconds: 7 * 86400, CookieSameSite: "lax", BrowserContentAllowed: true, BrowserRetentionSeconds: 86400, ResponsesStorageAllowed: true, AsyncContentAllowed: true}
}
func ReadRegionRuntime(ctx context.Context, id string) (RegionRuntimePolicy, error) {
	p := DefaultRegionRuntime(id)
	err := DB.WithContext(ctx).First(&p, "profile_id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = nil
	}
	return p, err
}
func ActiveRegionRuntime() (RegionRuntimePolicy, error) {
	if _, err := ActiveRegionProfile(); err != nil {
		return RegionRuntimePolicy{}, err
	}
	return ReadRegionRuntime(context.Background(), ActiveRegionID())
}
func SaveRegionRuntime(ctx context.Context, p RegionRuntimePolicy, expected int64) (*RegionRuntimePolicy, error) {
	safe := func(s string) bool { return !strings.ContainsFunc(s, unicode.IsControl) }
	if p.ProfileID != ActiveRegionID() || expected < 0 || expected >= maxSLARevision || strings.TrimSpace(p.BrandName) == "" || len(p.BrandName) > 128 || len(p.BrandByline) > 128 || !safe(p.BrandName) || !safe(p.BrandByline) || p.SessionTTLSeconds < 300 || p.SessionTTLSeconds > 30*86400 || (p.CookieSameSite != "lax" && p.CookieSameSite != "strict") || p.BrowserRetentionSeconds < 60 || p.BrowserRetentionSeconds > 86400 {
		return nil, errors.New("invalid region runtime policy")
	}
	if p.CanonicalOrigin != "" {
		u, err := url.Parse(p.CanonicalOrigin)
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") || len(p.CanonicalOrigin) > 256 || !safe(p.CanonicalOrigin) {
			return nil, errors.New("canonical origin must be an HTTPS origin without a path or credentials")
		}
		if u.Hostname() == "" || (strings.Contains(u.Hostname(), ":") && !strings.HasPrefix(u.Host, "[")) {
			return nil, errors.New("canonical origin host is invalid")
		}
		if strings.ContainsFunc(u.Host, func(r rune) bool { return r > 127 }) {
			return nil, errors.New("canonical origin host must use ASCII or punycode")
		}
		u.Host = strings.TrimSuffix(strings.TrimSuffix(strings.ToLower(u.Host), ":443"), ":")
		p.CanonicalOrigin = strings.TrimSuffix(u.String(), "/")
	}
	p.Revision = expected + 1
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var profile RegionProfile
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND enabled = ?", p.ProfileID, true).First(&profile).Error; err != nil {
			return err
		}
		if expected == 0 {
			r := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&p)
			if r.Error != nil {
				return r.Error
			}
			if r.RowsAffected != 1 {
				return ErrRegionRuntimeConflict
			}
			return nil
		}
		r := tx.Model(&RegionRuntimePolicy{}).Where("profile_id = ? AND revision = ?", p.ProfileID, expected).Select("*").Omit("profile_id").Updates(&p)
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected != 1 {
			return ErrRegionRuntimeConflict
		}
		return nil
	})
	return &p, err
}
