// Package channelguard owns process-local channel admission and HTTP deadlines.
package channelguard

import (
	"errors"
	"sync"
	"time"

	"starhub/common"
)

var ErrUnavailable = errors.New("channel concurrency limit or slow-response cooldown reached")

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
