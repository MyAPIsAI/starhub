package controller

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

type accountActivityFilter struct {
	from, until      int64
	query, reference string
	status           int
}

func readAccountActivityFilter(q url.Values, tab string) (accountActivityFilter, error) {
	f := accountActivityFilter{query: strings.TrimSpace(q.Get("q")), reference: strings.TrimSpace(q.Get("reference"))}
	invalid := errors.New("invalid activity filters; dates must be inclusive UTC calendar dates")
	if len(f.query) > 256 || len(f.reference) > 192 || (f.query != "" && tab != "logs") || (f.reference != "" && tab != "ledger" && tab != "orders") {
		return f, invalid
	}
	for _, key := range []string{"from", "to"} {
		if value := q.Get(key); value != "" {
			date, err := time.Parse("2006-01-02", value)
			if err != nil || date.Unix() < 0 || (tab != "logs" && tab != "ledger" && tab != "orders") {
				return f, invalid
			}
			if key == "from" {
				f.from = date.Unix()
			} else {
				f.until = date.AddDate(0, 0, 1).Unix()
			}
		}
	}
	if f.until > 0 && f.from >= f.until {
		return f, invalid
	}
	if value := q.Get("status"); value != "" {
		n, err := strconv.Atoi(value)
		if tab != "logs" || err != nil || n < 1 || n > 3 {
			return f, invalid
		}
		f.status = n
	}
	return f, nil
}

func (f accountActivityFilter) apply(db *gorm.DB, tab string) *gorm.DB {
	if f.from > 0 {
		db = db.Where("created_at >= ?", f.from)
	}
	if f.until > 0 {
		db = db.Where("created_at < ?", f.until)
	}
	if f.status > 0 {
		db = db.Where("status = ?", f.status)
	}
	// Escaped LIKE patterns retain literal percent, underscore and escape characters.
	pattern := func(value string) string {
		return "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(value)) + "%"
	}
	if f.query != "" {
		p := pattern(f.query)
		db = db.Where("(LOWER(request_id) LIKE ? ESCAPE '!' OR LOWER(token_name) LIKE ? ESCAPE '!' OR LOWER(model) LIKE ? ESCAPE '!' OR LOWER(requested_model) LIKE ? ESCAPE '!' OR LOWER(error_code) LIKE ? ESCAPE '!')", p, p, p, p, p)
	}
	if f.reference != "" {
		column := "operation_id"
		if tab == "orders" {
			column = "order_number"
		}
		db = db.Where("LOWER("+column+") LIKE ? ESCAPE '!'", pattern(f.reference))
	}
	return db
}
