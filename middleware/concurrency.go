package middleware

import (
	"net/http"
	"strconv"
	"sync"
	"sync/atomic"

	"starhub/common"
	"starhub/config"
)

// ConcurrencyLimiter reserves account and replica slots under one admission lock.
// Default is 50 concurrent requests per account; 0 means unlimited.
var (
	concurrencyMu      sync.RWMutex
	concurrentCounters sync.Map // userID (int64) -> *atomic.Int64
	globalInFlight     atomic.Int64
)

// ConfigureConcurrency sets the per-account and global concurrency limits.
func ConfigureConcurrency(perAccount, global int64) {
	_ = config.ApplyConcurrencyOptions(map[string]string{
		config.OptionAccountConcurrencyLimit: strconv.FormatInt(min(1_000_000, max(0, perAccount)), 10),
		config.OptionGlobalConcurrencyLimit:  strconv.FormatInt(min(1_000_000, max(0, global)), 10),
	})
}

// GetMaxConcurrent returns the current per-account limit.
func GetMaxConcurrent() int64 {
	return config.Current().AccountConcurrencyLimit
}

// ConcurrencyLimit middleware enforces per-account and global in-flight
// request limits. Requests exceeding the limit receive 429. The counter
// is decremented via defer when the request completes, so stream
// completions and cancellations reliably release the slot.
func ConcurrencyLimit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		userID, _ := r.Context().Value(common.CtxUserID).(int64)
		concurrencyMu.Lock()
		policy := config.Current()
		maxConcurrent, maxGlobal := policy.AccountConcurrencyLimit, policy.GlobalConcurrencyLimit
		if maxGlobal > 0 && globalInFlight.Load() >= maxGlobal {
			concurrencyMu.Unlock()
			SetRequestFailure(r.Context(), "concurrency", "platform_concurrency_exceeded", "Platform concurrency limit exceeded.")
			w.Header().Set("Retry-After", "1")
			writeRelayRequestError(w, r, http.StatusTooManyRequests, "rate_limit_error", "platform_concurrency_exceeded", "platform is at maximum concurrency; retry later")
			return
		}

		var counter *atomic.Int64
		if userID > 0 {
			val, _ := concurrentCounters.LoadOrStore(userID, &atomic.Int64{})
			counter = val.(*atomic.Int64)
			if maxConcurrent > 0 && counter.Load() >= maxConcurrent {
				concurrencyMu.Unlock()
				SetRequestFailure(r.Context(), "concurrency", "account_concurrency_exceeded", "Account concurrency limit exceeded.")
				w.Header().Set("Retry-After", "1")
				writeRelayRequestError(w, r, http.StatusTooManyRequests, "rate_limit_error", "account_concurrency_exceeded", "account concurrency limit exceeded")
				return
			}
			counter.Add(1)
		}
		// Unlimited policies still track live work so later reductions are exact.
		globalInFlight.Add(1)
		concurrencyMu.Unlock()
		defer func() {
			concurrencyMu.Lock()
			defer concurrencyMu.Unlock()
			if counter != nil {
				counter.Add(-1)
			}
			globalInFlight.Add(-1)
		}()
		next.ServeHTTP(w, r)
	})
}

// ResetConcurrency clears all counters (used by tests).
func ResetConcurrency() {
	concurrencyMu.Lock()
	defer concurrencyMu.Unlock()
	concurrentCounters.Range(func(key, val any) bool {
		concurrentCounters.Delete(key)
		return true
	})
	globalInFlight.Store(0)
}
