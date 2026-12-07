package service

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm/clause"
	"starhub/model"
)

// The bundled snapshot contains exact identities checked against the listed
// official sources. It is a fallback with its original retrieval timestamp.
//
//go:embed data/official-models.json
var officialModelSnapshot []byte

var errOfficialModelVersionChanged = errors.New("official model version changed")

var officialPriceSources = map[string]string{
	"deepseek": "https://api-docs.deepseek.com/quick_start/pricing/",
	"zai":      "https://docs.z.ai/guides/overview/pricing",
	"kimi":     "https://platform.kimi.ai/docs/pricing/chat",
}

func MetadataRefreshInterval() (time.Duration, error) {
	raw := os.Getenv("STARHUB_METADATA_REFRESH_INTERVAL")
	if raw == "" {
		return 24 * time.Hour, nil
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d < 10*time.Minute || d > 7*24*time.Hour {
		return 0, fmt.Errorf("STARHUB_METADATA_REFRESH_INTERVAL must be between 10m and 168h")
	}
	return d, nil
}

func BundledOfficialModels() []model.OfficialModelData {
	var records []model.OfficialModelData
	_ = json.Unmarshal(officialModelSnapshot, &records)
	return records
}

func matchOfficialModel(records []model.OfficialModelData, work *model.ModelEnrichment) *model.OfficialModelData {
	for i := range records {
		r := &records[i]
		if work.Provider != "" {
			if r.Provider == work.Provider && r.ID == work.OfficialModel && r.Region == work.Region && (work.Version == "" || r.Version == work.Version) {
				return r
			}
			continue
		}
		if work.Model == r.ID {
			return r
		}
		for _, alias := range r.Aliases {
			if work.Model == alias {
				return r
			}
		}
	}
	return nil
}

func officialSnapshotHash(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func RunModelEnrichment(ctx context.Context) {
	interval, err := MetadataRefreshInterval()
	if err != nil {
		log.Print(err)
		return
	}
	if err := model.QueueExistingModelEnrichment(ctx); err != nil {
		log.Printf("model metadata backfill queue failed: %v", err)
	}
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		if err := RunModelEnrichmentOnce(ctx, interval); err != nil && ctx.Err() == nil {
			log.Printf("model metadata enrichment failed: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func RunModelEnrichmentOnce(ctx context.Context, interval time.Duration) error {
	for range 10 {
		now := time.Now()
		work, err := model.ClaimModelEnrichment(ctx, now.Unix())
		if err != nil {
			return err
		}
		if work == nil {
			return nil
		}
		seed := matchOfficialModel(BundledOfficialModels(), work)
		var identitySources []model.ModelIdentitySource
		if seed == nil && work.Provider == "" {
			for _, candidate := range BundledOfficialModels() {
				sources, resolveErr := model.ResolveOfficialModelSources(ctx, work.Model, &candidate, false)
				if resolveErr != nil {
					return resolveErr
				}
				if len(sources) == 0 {
					continue
				}
				if seed != nil {
					seed = nil
					identitySources = nil
					break
				}
				copy := candidate
				seed = &copy
				identitySources = sources
			}
		}
		if seed != nil {
			identitySources, err = model.ResolveOfficialModelSources(ctx, work.Model, seed, work.ManualBinding)
			if err != nil {
				return err
			}
			if len(identitySources) == 0 {
				seed = nil
			}
		}
		if seed == nil {
			if err := model.FinishModelEnrichment(ctx, work, nil, "official_model_unmatched", false, now.Add(interval).Unix()); err != nil {
				return err
			}
			continue
		}
		records, failure := cachedOfficialCatalog(ctx, seed.Provider, interval)
		data := matchOfficialModel(records, &model.ModelEnrichment{Provider: seed.Provider, OfficialModel: seed.ID, Version: seed.Version, Region: seed.Region})
		if data != nil {
			data.IdentitySources = identitySources
		}
		if data == nil {
			failure = "official_model_version_changed"
		}
		if failure == "official_source_incomplete" && data != nil && data.TypeError == "" && data.PriceError == "" {
			failure = ""
		}
		next := now.Add(interval).Unix()
		if failure != "" {
			delay := time.Minute * time.Duration(1<<min(work.Attempts, 6))
			next = now.Add(delay).Unix()
		}
		if err := model.FinishModelEnrichment(ctx, work, data, failure, failure != "", next); err != nil {
			return err
		}
	}
	return nil
}

func cachedOfficialCatalog(ctx context.Context, provider string, interval time.Duration) ([]model.OfficialModelData, string) {
	var cache model.OfficialCatalogCache
	var records []model.OfficialModelData
	if err := model.DB.WithContext(ctx).First(&cache, "provider = ?", provider).Error; err == nil {
		_ = json.Unmarshal([]byte(cache.Snapshot), &records)
		valid := records[:0]
		for _, record := range records {
			if record.Provider == provider && retainUsableOfficialParts(&record, time.Now()) && model.ValidateOfficialModelData(&record) == nil {
				valid = append(valid, record)
			}
		}
		records = valid
		if len(records) > 0 && cache.NextFetchAt > time.Now().Unix() {
			return records, cache.LastError
		}
		if len(records) > 0 && cache.LastError == "" && cache.FetchedAt > time.Now().Add(-interval).Unix() {
			return records, ""
		}
	}
	if len(records) == 0 {
		for _, r := range BundledOfficialModels() {
			if r.Provider == provider {
				records = append(records, r)
			}
		}
	}
	updated, err := fetchOfficialCatalog(ctx, provider, records)
	if err != nil {
		// Old facts keep their original age and are never advertised as newly verified.
		usable := records[:0]
		for _, r := range records {
			if retainUsableOfficialParts(&r, time.Now()) {
				usable = append(usable, r)
			}
		}
		raw, _ := json.Marshal(usable)
		fallback := model.OfficialCatalogCache{Provider: provider, Snapshot: string(raw), FetchedAt: cache.FetchedAt, NextFetchAt: time.Now().Add(time.Minute).Unix(), LastError: "official_source_unavailable"}
		_ = model.DB.WithContext(ctx).Clauses(clause.OnConflict{UpdateAll: true}).Create(&fallback).Error
		return usable, "official_source_unavailable"
	}
	raw, _ := json.Marshal(updated)
	cache = model.OfficialCatalogCache{Provider: provider, Snapshot: string(raw), FetchedAt: time.Now().Unix()}
	for _, record := range updated {
		if record.TypeError != "" || record.PriceError != "" {
			cache.LastError = "official_source_incomplete"
			cache.NextFetchAt = time.Now().Add(time.Minute).Unix()
		}
	}
	if err := model.DB.WithContext(ctx).Clauses(clause.OnConflict{UpdateAll: true}).Create(&cache).Error; err != nil {
		return records, "official_cache_write_failed"
	}
	return updated, cache.LastError
}

func retainUsableOfficialParts(record *model.OfficialModelData, now time.Time) bool {
	priceAt, priceErr := time.Parse(time.RFC3339, record.RetrievedAt)
	typeAt, typeErr := time.Parse(time.RFC3339, record.TypeRetrievedAt)
	priceFresh := priceErr == nil && priceAt.After(now.Add(-30*24*time.Hour))
	typeFresh := typeErr == nil && typeAt.After(now.Add(-30*24*time.Hour))
	if !priceFresh {
		record.Prices = nil
		record.Variants = nil
		record.PriceError = "official_price_expired"
	}
	if !typeFresh {
		record.TypeError = "official_type_expired"
	}
	return priceFresh || typeFresh
}

func fetchOfficialCatalog(ctx context.Context, provider string, fallback []model.OfficialModelData) ([]model.OfficialModelData, error) {
	endpoint, ok := officialPriceSources[provider]
	if !ok {
		return nil, fmt.Errorf("unsupported provider")
	}
	body, err := fetchOfficialDocument(ctx, endpoint)
	var records []model.OfficialModelData
	if err == nil {
		records, err = parseOfficialCatalog(provider, body, time.Now())
	}
	identityChanged := errors.Is(err, errOfficialModelVersionChanged)
	if err != nil {
		for _, seed := range BundledOfficialModels() {
			if seed.Provider != provider {
				continue
			}
			r := seed
			for _, old := range fallback {
				if old.ID == r.ID && old.Version == r.Version {
					r = old
					break
				}
			}
			r.PriceError = "official_price_unavailable"
			r.TypeError = ""
			at, _ := time.Parse(time.RFC3339, r.RetrievedAt)
			if at.Before(time.Now().Add(-30 * 24 * time.Hour)) {
				r.Prices = nil
				r.Variants = nil
			}
			records = append(records, r)
		}
	}
	for i := range records {
		if identityChanged {
			records[i].TypeError = "official_model_version_changed"
			records[i].ModelType = ""
			records[i].Prices = nil
			records[i].Variants = nil
			continue
		}
		for _, old := range fallback {
			if old.ID == records[i].ID && old.Version == records[i].Version {
				records[i].ModelType = old.ModelType
				records[i].InputModalities = old.InputModalities
				records[i].OutputModalities = old.OutputModalities
				records[i].TypeRetrievedAt = old.TypeRetrievedAt
				records[i].TypeContentHash = old.TypeContentHash
			}
		}
		typeBody, err := fetchOfficialDocument(ctx, records[i].TypeSourceURL)
		if err != nil {
			records[i].TypeError = "official_type_unavailable"
			continue
		}
		if err := refreshOfficialType(&records[i], typeBody, time.Now()); err != nil {
			records[i].TypeError = "official_type_unavailable"
		}
	}
	return records, nil
}

func fetchOfficialDocument(ctx context.Context, endpoint string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "StarHub-Official-Metadata/1.0")
	req.Header.Set("Accept", "text/html")
	client := &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("official source unavailable")
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, (4<<20)+1))
	if err != nil || len(body) > 4<<20 {
		return nil, fmt.Errorf("official document exceeds limit")
	}
	return body, nil
}

func refreshOfficialType(record *model.OfficialModelData, body []byte, at time.Time) error {
	input, output, err := parseOfficialModalities(record, body)
	if err != nil {
		return err
	}
	kind := model.ModelTypeFromModalities(input, output)
	if kind == "" {
		return fmt.Errorf("official modalities are ambiguous")
	}
	record.ModelType, record.InputModalities, record.OutputModalities = kind, input, output
	record.TypeRetrievedAt = at.UTC().Format(time.RFC3339)
	record.TypeContentHash = officialSnapshotHash(body)
	return nil
}

var tableRowRE = regexp.MustCompile(`(?is)<tr\b[^>]*>(.*?)</tr>`)
var tableCellRE = regexp.MustCompile(`(?is)<t[dh]\b[^>]*>(.*?)</t[dh]>`)
var htmlTagRE = regexp.MustCompile(`(?s)<[^>]*>`)
var usdPriceRE = regexp.MustCompile(`^\$([0-9]+(?:\.[0-9]+)?)(?:\s*/\s*MTok)?$`)

func officialTableRows(body []byte) [][]string {
	var rows [][]string
	for _, r := range tableRowRE.FindAllSubmatch(body, -1) {
		var cells []string
		for _, c := range tableCellRE.FindAllSubmatch(r[1], -1) {
			cells = append(cells, strings.TrimSpace(html.UnescapeString(htmlTagRE.ReplaceAllString(string(c[1]), ""))))
		}
		if len(cells) > 0 {
			rows = append(rows, cells)
		}
	}
	return rows
}

func parseOfficialCatalog(provider string, body []byte, at time.Time) ([]model.OfficialModelData, error) {
	var records []model.OfficialModelData
	rows := officialTableRows(body)
	for _, seed := range BundledOfficialModels() {
		if seed.Provider != provider {
			continue
		}
		record := seed
		record.Prices = nil
		record.Variants = nil
		price := func(v string) (string, error) {
			m := usdPriceRE.FindStringSubmatch(v)
			if len(m) != 2 {
				return "", fmt.Errorf("invalid official price")
			}
			return m[1], nil
		}
		switch provider {
		case "zai":
			if !strings.Contains(string(body), "USD") || !strings.Contains(string(body), "1M tokens") {
				return nil, fmt.Errorf("official pricing units changed")
			}
			headerOK := false
			for _, row := range rows {
				if len(row) > 0 && row[0] == "Model" {
					headerOK = len(row) == 5 && row[1] == "Input" && row[2] == "Cached Input" && row[3] == "Cached Input Storage" && row[4] == "Output"
				}
				if len(row) == 5 && strings.EqualFold(row[0], record.ID) {
					if !headerOK {
						return nil, fmt.Errorf("official price headers changed")
					}
					values := map[string]string{}
					for key, index := range map[string]int{"input_per_m": 1, "output_per_m": 4, "cache_read_per_m": 2} {
						v, e := price(row[index])
						if e != nil {
							return nil, e
						}
						values[key] = v
					}
					record.Prices = values
					break
				}
			}
		case "deepseek":
			// Physical row order is validated before interpreting merged table cells.
			modelColumnOK, versionColumnOK := false, false
			for _, row := range rows {
				if len(row) == 3 && row[0] == "MODEL" {
					modelColumnOK = row[1] == record.ID || row[1] == record.ID+"(1)"
				}
				if len(row) == 3 && row[0] == "MODEL VERSION" {
					versionColumnOK = row[1] == record.Version
				}
			}
			if !modelColumnOK || !versionColumnOK {
				return nil, errOfficialModelVersionChanged
			}
			text := strings.Join(strings.Fields(html.UnescapeString(htmlTagRE.ReplaceAllString(string(body), " "))), " ")
			if !strings.Contains(text, "Peak hours are 01:00 - 04:00 and 06:00 - 10:00 UTC, Monday through Friday, excluding Chinese public holidays") {
				return nil, fmt.Errorf("official peak pricing conditions changed")
			}
			off, peak := map[string]string{}, map[string]string{}
			activeKey := ""
			for _, row := range rows {
				if len(row) < 3 || row[len(row)-3] != "OFF-PEAK" && row[len(row)-3] != "PEAK" {
					activeKey = ""
					continue
				}
				if len(row) >= 4 {
					label := strings.Join(strings.Fields(row[len(row)-4]), "")
					activeKey = map[string]string{"1MINPUTTOKENS(CACHEHIT)": "cache_read_per_m", "1MINPUTTOKENS(CACHEMISS)": "input_per_m", "1MOUTPUTTOKENS": "output_per_m"}[label]
				}
				if activeKey == "" || len(row) > 5 {
					return nil, fmt.Errorf("official price row identity changed")
				}
				target := peak
				if row[len(row)-3] == "OFF-PEAK" {
					target = off
				}
				if _, duplicate := target[activeKey]; duplicate {
					return nil, fmt.Errorf("duplicate official price row")
				}
				v, err := price(row[len(row)-2])
				if err != nil {
					return nil, err
				}
				target[activeKey] = v
			}
			if len(off) != 3 || len(peak) != 3 {
				return nil, fmt.Errorf("incomplete official price table")
			}
			record.Prices = peak
			record.Variants = []model.OfficialPriceVariant{{Name: "peak", Conditions: "UTC weekdays 01:00-04:00 and 06:00-10:00, excluding Chinese public holidays", Prices: peak}, {Name: "off_peak", Conditions: "All remaining times, weekends and Chinese public holidays", Prices: off}}
		case "kimi":
			// Mintlify's DocTable serializes literal cells into its page payload.
			// Read a bounded exact row; never evaluate scripts from a pricing page.
			s := string(body)
			if !strings.Contains(s, "5m writes") || !strings.Contains(s, "1h writes") || !strings.Contains(s, "MTok") {
				return nil, fmt.Errorf("official cache pricing units changed")
			}
			rowAt := strings.Index(s, "children:`"+record.ID+"`")
			if rowAt < 0 {
				return nil, fmt.Errorf("official model price row not found")
			}
			columnsAt := strings.LastIndex(s[:rowAt], "columns:[")
			if columnsAt < 0 {
				return nil, fmt.Errorf("official price headers missing")
			}
			columnsEnd := strings.Index(s[columnsAt:rowAt], "],rows:")
			if columnsEnd < 0 {
				return nil, fmt.Errorf("official price headers changed")
			}
			headers := regexp.MustCompile("(?:title|children):`([^`]+)`").FindAllStringSubmatch(s[columnsAt:columnsAt+columnsEnd], -1)
			expectedHeaders := []string{"Model", "Input", "Output", "Cached Input", "5m writes", "1h writes"}
			if len(headers) != len(expectedHeaders) {
				return nil, fmt.Errorf("official price headers changed")
			}
			for i, header := range headers {
				if header[1] != expectedHeaders[i] {
					return nil, fmt.Errorf("official price columns changed")
				}
			}
			if !strings.Contains(s, "billed at 60% of the standard price") {
				return nil, fmt.Errorf("official batch pricing conditions changed")
			}
			pattern := "children:`" + regexp.QuoteMeta(record.ID) + "`\\}\\),`(\\$[0-9.]+ / MTok)`,`(\\$[0-9.]+ / MTok)`,`(\\$[0-9.]+ / MTok)`,`(\\$[0-9.]+ / MTok)`,`(\\$[0-9.]+ / MTok)`"
			m := regexp.MustCompile(pattern).FindStringSubmatch(s)
			if len(m) == 6 {
				record.Prices = map[string]string{}
				for n, key := range []string{"input_per_m", "output_per_m", "cache_read_per_m", "cache_write_5m_per_m", "cache_write_1h_per_m"} {
					v, e := price(m[n+1])
					if e != nil {
						return nil, e
					}
					record.Prices[key] = v
				}
			}
		default:
			return nil, fmt.Errorf("unsupported provider")
		}
		if len(record.Prices) == 0 {
			return nil, fmt.Errorf("official model price row not found")
		}
		record.RetrievedAt = at.UTC().Format(time.RFC3339)
		record.ContentHash = officialSnapshotHash(body)
		record.ParserVersion = "official-html-v1"
		if err := model.ValidateOfficialModelData(&record); err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	if len(records) == 0 {
		return nil, fmt.Errorf("official provider has no configured models")
	}
	return records, nil
}
