package middleware

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
)

func TestConcurrencyAdmissionReservesRealParallelWork(t *testing.T) {
	for _, policy := range []struct {
		name                  string
		account, global, want int64
	}{{"account", 3, 0, 3}, {"global_only", 0, 4, 4}, {"both", 5, 2, 2}} {
		t.Run(policy.name, func(t *testing.T) {
			ResetConcurrency()
			ConfigureConcurrency(policy.account, policy.global)
			t.Cleanup(func() { ConfigureConcurrency(50, 0) })
			var admitted atomic.Int64
			rejected := make(chan struct{}, 64)
			started, release := make(chan struct{}), make(chan struct{})
			handler := ConcurrencyLimit(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				admitted.Add(1)
				<-release
			}))
			var ready, workers sync.WaitGroup
			ready.Add(64)
			for range 64 {
				workers.Go(func() {
					ready.Done()
					<-started
					r := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
					r = r.WithContext(common.WithValues(r.Context(), common.CtxUserID, int64(7)))
					w := httptest.NewRecorder()
					handler.ServeHTTP(w, r)
					if w.Code == http.StatusTooManyRequests {
						rejected <- struct{}{}
					}
				})
			}
			ready.Wait()
			close(started)
			// Every rejected request completes while admitted handlers remain blocked.
			deadline := time.After(10 * time.Second)
			for range 64 - policy.want {
				select {
				case <-rejected:
				case <-deadline:
					close(release)
					workers.Wait()
					t.Fatalf("admission exceeded the limit: admitted=%d want=%d", admitted.Load(), policy.want)
				}
			}
			close(release)
			workers.Wait()
			if admitted.Load() != policy.want || globalInFlight.Load() != 0 {
				t.Fatalf("admitted=%d want=%d remaining=%d", admitted.Load(), policy.want, globalInFlight.Load())
			}
		})
	}
}

func TestConcurrencyPolicyChangesRetainUnlimitedInFlightRequests(t *testing.T) {
	ResetConcurrency()
	ConfigureConcurrency(0, 0)
	t.Cleanup(func() { ConfigureConcurrency(50, 0) })
	entered, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	handler := ConcurrencyLimit(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		<-release
	}))
	request := func() *http.Request {
		r := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		return r.WithContext(common.WithValues(r.Context(), common.CtxUserID, int64(9)))
	}
	go func() { defer close(done); handler.ServeHTTP(httptest.NewRecorder(), request()) }()
	<-entered
	for _, limits := range [][2]int64{{1, 0}, {0, 1}, {1, 1}} {
		ConfigureConcurrency(limits[0], limits[1])
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, request())
		if w.Code != 429 {
			t.Fatalf("policy %v lost in-flight work: %d", limits, w.Code)
		}
	}
	close(release)
	<-done
	if globalInFlight.Load() != 0 {
		t.Fatal("slot leaked")
	}
}
