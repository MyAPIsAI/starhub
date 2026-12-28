// Package channelguard owns process-local channel admission and HTTP deadlines.
package channelguard

import (
	"context"
	"errors"
	"io"
	"net/http"
	"sync"
	"time"

	"starhub/common"
)

var ErrUnavailable = errors.New("channel concurrency limit or slow-response cooldown reached")
var ErrFirstByteTimeout = errors.New("channel first-byte timeout exceeded")
var ErrTotalTimeout = errors.New("channel total timeout exceeded")

type state struct {
	policy       common.ChannelTrafficPolicy
	generation   string
	active, slow int
	until, seen  time.Time
}

type Manager struct {
	mu     sync.Mutex
	states map[int64]*state
	now    func() time.Time
	checks uint64
}

func NewManager() *Manager { return &Manager{states: map[int64]*state{}, now: time.Now} }

var Default = NewManager()

func gated(p common.ChannelTrafficPolicy) bool {
	return p.MaxConcurrency > 0 || p.SlowProtectionEnabled()
}

func (m *Manager) current(id int64, generation string, p common.ChannelTrafficPolicy) *state {
	now := m.now()
	m.checks++
	if m.checks%256 == 0 {
		for key, value := range m.states {
			if value.active == 0 && !value.until.After(now) && now.Sub(value.seen) > 24*time.Hour {
				delete(m.states, key)
			}
		}
	}
	s := m.states[id]
	if s == nil {
		s = &state{}
		m.states[id] = s
	}
	if s.policy != p || s.generation != generation {
		s.policy, s.generation, s.slow, s.until = p, generation, 0, time.Time{}
	}
	s.seen = now
	return s
}

func (m *Manager) Available(id int64, generation string, p common.ChannelTrafficPolicy) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !gated(p) {
		if m.states[id] != nil {
			m.current(id, generation, p)
		}
		return true
	}
	s := m.current(id, generation, p)
	return !s.until.After(m.now()) && (p.MaxConcurrency == 0 || s.active < p.MaxConcurrency)
}

type Lease struct {
	manager    *Manager
	state      *state
	policy     common.ChannelTrafficPolicy
	generation string
	once       sync.Once
}

func (m *Manager) Acquire(id int64, generation string, p common.ChannelTrafficPolicy) (*Lease, error) {
	l := &Lease{manager: m, policy: p, generation: generation}
	if !gated(p) {
		m.Available(id, generation, p)
		return l, nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.current(id, generation, p)
	if s.until.After(m.now()) || p.MaxConcurrency > 0 && s.active >= p.MaxConcurrency {
		return nil, ErrUnavailable
	}
	s.active++
	l.state = s
	return l, nil
}

// Release also handles unsent attempts; they never change slow-response history.
func (l *Lease) Release() { l.complete(0, false) }
func (l *Lease) complete(first time.Duration, known bool) {
	l.once.Do(func() {
		if l.state == nil {
			return
		}
		m := l.manager
		m.mu.Lock()
		defer m.mu.Unlock()
		s := l.state
		s.active--
		if s.generation != l.generation || s.policy != l.policy || !known || !l.policy.SlowProtectionEnabled() {
			return
		}
		if first < time.Duration(l.policy.SlowResponseThresholdMS)*time.Millisecond {
			s.slow = 0
			return
		}
		s.slow++
		if s.slow >= l.policy.SlowResponseConsecutive {
			s.slow = 0
			s.until = m.now().Add(time.Duration(l.policy.CooldownSeconds) * time.Second)
		}
	})
}

// Do keeps the concurrency lease and total deadline until EOF or Body.Close.
// Headers alone do not satisfy the first-body-byte deadline.
func (l *Lease) Do(client *http.Client, req *http.Request) (*http.Response, error) {
	if !gated(l.policy) && l.policy.FirstByteTimeoutMS == 0 && l.policy.TotalTimeoutMS == 0 {
		return client.Do(req)
	}
	parent := req.Context()
	ctx, cancel := context.WithCancelCause(parent)
	started := time.Now()
	var mu sync.Mutex
	first, seen, done := time.Duration(0), false, false
	var firstTimer, totalTimer *time.Timer
	if l.policy.FirstByteTimeoutMS > 0 {
		firstTimer = time.AfterFunc(time.Duration(l.policy.FirstByteTimeoutMS)*time.Millisecond, func() {
			mu.Lock()
			defer mu.Unlock()
			if !seen && !done {
				cancel(ErrFirstByteTimeout)
			}
		})
	}
	if l.policy.TotalTimeoutMS > 0 {
		totalTimer = time.AfterFunc(time.Duration(l.policy.TotalTimeoutMS)*time.Millisecond, func() { cancel(ErrTotalTimeout) })
	}
	var finishOnce sync.Once
	finish := func() {
		finishOnce.Do(func() {
			mu.Lock()
			done = true
			if firstTimer != nil {
				firstTimer.Stop()
			}
			if totalTimer != nil {
				totalTimer.Stop()
			}
			latency, known := first, seen
			if !known && parent.Err() == nil && (errors.Is(context.Cause(ctx), ErrFirstByteTimeout) || errors.Is(context.Cause(ctx), ErrTotalTimeout)) {
				latency, known = time.Since(started), true
			}
			mu.Unlock()
			l.complete(latency, known)
			cancel(nil)
		})
	}
	markFirst := func() {
		mu.Lock()
		defer mu.Unlock()
		if !seen {
			first, seen = time.Since(started), true
			if firstTimer != nil {
				firstTimer.Stop()
			}
		}
	}
	resp, err := client.Do(req.WithContext(ctx))
	if err != nil {
		finish()
		return resp, err
	}
	if resp.Body == nil {
		finish()
		return resp, nil
	}
	resp.Body = &body{ReadCloser: resp.Body, first: markFirst, finish: finish}
	return resp, nil
}

type body struct {
	io.ReadCloser
	first, finish func()
}

func (b *body) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if n > 0 {
		b.first()
	}
	if err != nil {
		b.finish()
	}
	return n, err
}
func (b *body) Close() error { defer b.finish(); return b.ReadCloser.Close() }

type leaseKey struct{}

func WithLease(ctx context.Context, lease *Lease) context.Context {
	return context.WithValue(ctx, leaseKey{}, lease)
}
func Do(ctx context.Context, client *http.Client, req *http.Request) (*http.Response, error) {
	if lease, ok := ctx.Value(leaseKey{}).(*Lease); ok {
		return lease.Do(client, req)
	}
	return client.Do(req)
}
