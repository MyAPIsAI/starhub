package channelguard

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
)

func TestConcurrentAdmissionAndIdempotentRelease(t *testing.T) {
	m := NewManager()
	p := common.ChannelTrafficPolicy{MaxConcurrency: 2}
	var admitted atomic.Int64
	var leasesMu sync.Mutex
	var leases []*Lease
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if lease, err := m.Acquire(1, "a", p); err == nil {
				admitted.Add(1)
				leasesMu.Lock()
				leases = append(leases, lease)
				leasesMu.Unlock()
			}
		}()
	}
	wg.Wait()
	if admitted.Load() != 2 || m.Available(1, "a", p) || !m.Available(2, "a", p) {
		t.Fatal("channel limit is not isolated and atomic")
	}
	for _, lease := range leases {
		lease.Release()
		lease.Release()
	}
	if !m.Available(1, "a", p) {
		t.Fatal("released capacity remained unavailable")
	}
}

func TestConsecutiveSlowResponsesCooldownAndConfigurationChanges(t *testing.T) {
	m := NewManager()
	now := time.Now()
	m.now = func() time.Time { return now }
	p := common.ChannelTrafficPolicy{SlowResponseThresholdMS: 100, SlowResponseConsecutive: 2, CooldownSeconds: 10}
	finish := func(latency time.Duration) {
		lease, err := m.Acquire(1, "a", p)
		if err != nil {
			t.Fatal(err)
		}
		lease.complete(latency, true)
	}
	finish(150 * time.Millisecond)
	finish(20 * time.Millisecond)
	finish(150 * time.Millisecond)
	if !m.Available(1, "a", p) {
		t.Fatal("fast response did not reset the consecutive count")
	}
	finish(150 * time.Millisecond)
	if m.Available(1, "a", p) {
		t.Fatal("slow-response cooldown not applied")
	}
	if _, err := m.Acquire(1, "a", p); err != ErrUnavailable {
		t.Fatal("cooldown admitted a new attempt", err)
	}
	now = now.Add(11 * time.Second)
	if !m.Available(1, "a", p) {
		t.Fatal("cooldown did not expire")
	}
	finish(150 * time.Millisecond)
	finish(150 * time.Millisecond)
	if !m.Available(1, "a", common.ChannelTrafficPolicy{}) || !m.Available(1, "a", p) {
		t.Fatal("explicit policy reset retained old cooldown")
	}
	old, _ := m.Acquire(1, "a", p)
	if !m.Available(1, "new-endpoint", p) {
		t.Fatal("endpoint change retained old feedback")
	}
	old.complete(time.Second, true)
	finish(150 * time.Millisecond)
	if !m.Available(1, "a", p) {
		t.Fatal("old endpoint result altered new feedback")
	}
}

func TestDeadlinesCoverHeadersAndBodyAndReleaseCapacity(t *testing.T) {
	for _, kind := range []string{"first-byte", "total"} {
		t.Run(kind, func(t *testing.T) {
			up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(200)
				w.(http.Flusher).Flush()
				if kind == "total" {
					_, _ = w.Write([]byte("a"))
					w.(http.Flusher).Flush()
				}
				<-r.Context().Done()
			}))
			defer up.Close()
			p := common.ChannelTrafficPolicy{MaxConcurrency: 1}
			if kind == "first-byte" {
				p.FirstByteTimeoutMS = 80
			} else {
				p.FirstByteTimeoutMS, p.TotalTimeoutMS = 1000, 160
			}
			m := NewManager()
			lease, _ := m.Acquire(1, "a", p)
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			r, _ := http.NewRequestWithContext(ctx, "GET", up.URL, nil)
			resp, err := lease.Do(up.Client(), r)
			if err != nil {
				t.Fatal(err)
			}
			_, err = io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			if err == nil || ctx.Err() != nil || !m.Available(1, "a", p) {
				t.Fatal("channel deadline did not interrupt and release", err, ctx.Err())
			}
		})
	}
}

func TestFirstByteTimerStopsWhileTotalDeadlineStillApplies(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("a"))
		w.(http.Flusher).Flush()
		select {
		case <-time.After(150 * time.Millisecond):
			_, _ = w.Write([]byte("b"))
		case <-r.Context().Done():
		}
	}))
	defer up.Close()
	p := common.ChannelTrafficPolicy{MaxConcurrency: 1, FirstByteTimeoutMS: 80, TotalTimeoutMS: 1000}
	m := NewManager()
	lease, _ := m.Acquire(1, "a", p)
	r, _ := http.NewRequest("GET", up.URL, nil)
	resp, err := lease.Do(up.Client(), r)
	if err != nil {
		t.Fatal(err)
	}
	value, err := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if err != nil || string(value) != "ab" || !m.Available(1, "a", p) {
		t.Fatal("first-byte timer interrupted a healthy body", string(value), err)
	}
}
