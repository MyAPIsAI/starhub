package controller

import (
	"encoding/csv"
	"errors"
	"gorm.io/gorm"
	"net/http"
	"starhub/common"
	"starhub/model"
	"starhub/service/authz"
	"strconv"
	"time"
)

func GetFinanceHistory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if !authz.Allow(requestRole(r), authz.ResourceFinance, authz.ActionRead) {
		common.ApiError(w, 403, "finance privilege required")
		return
	}
	q := r.URL.Query()
	userID, err := strconv.ParseInt(q.Get("user_id"), 10, 64)
	filters, filterErr := readLogFilters(q, 0)
	if err != nil || userID <= 0 || filterErr != nil || filters.From < 0 || filters.From%86400 != 0 || filters.Until%86400 != 0 || filters.Until <= filters.From || filters.Until-filters.From > 31*86400 || filters.Until > (time.Now().UTC().Unix()/86400+1)*86400 {
		common.ApiError(w, 400, "select an account and UTC midnight window of at most 31 days")
		return
	}
	report, err := model.ReadFinanceHistory(r.Context(), userID, filters.From, filters.Until)
	if err != nil {
		status := 500
		if errors.Is(err, gorm.ErrRecordNotFound) {
			status = 404
		}
		if errors.Is(err, model.ErrExportTooLarge) {
			status = 400
		}
		common.ApiError(w, status, "finance history unavailable; verify the account and narrow the range")
		return
	}
	if q.Get("format") == "csv" {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="canonical-money-history.csv"`)
		writer := csv.NewWriter(w)
		defer writer.Flush()
		_ = writer.Write([]string{"user_id", "from_utc_inclusive", "until_utc_exclusive", "sequence", "posted_at_unix", "type", "available_delta_nano", "reserved_delta_nano", "spent_delta_nano", "available_after_nano", "reserved_after_nano", "spent_after_nano", "log_id", "business_date", "business_timezone", "current_ledger_verified", "chronology_verified"})
		for _, entry := range report.Entries {
			_ = writer.Write([]string{strconv.FormatInt(userID, 10), strconv.FormatInt(report.From, 10), strconv.FormatInt(report.Until, 10), strconv.FormatInt(entry.Sequence, 10), strconv.FormatInt(entry.CreatedAt, 10), safeExportText(entry.Kind), entry.AvailableDeltaNano, entry.ReservedDeltaNano, entry.SpentDeltaNano, entry.AvailableAfterNano, entry.ReservedAfterNano, entry.SpentAfterNano, strconv.FormatInt(entry.LogID, 10), safeExportText(entry.BusinessDate), safeExportText(entry.BusinessTimezone), strconv.FormatBool(report.CurrentLedgerVerified), strconv.FormatBool(report.ChronologyVerified)})
		}
		return
	}
	if len(report.Entries) > 1000 {
		report.Entries = report.Entries[:1000]
		report.EntriesTruncated = true
	}
	common.ApiSuccess(w, report)
}
