package service

import (
	"context"
	"encoding/json"
	"errors"
	"hash/fnv"
	"log"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"starhub/config"
	"starhub/internal/hardfailure"
	"starhub/model"
)

type HardFailureAlertHealth struct {
	Delivery          ProductionOperationStatus `json:"delivery"`
	Mode              string                    `json:"mode"`
	Ready             bool                      `json:"ready"`
	Error             string                    `json:"error,omitempty"`
	Observed          uint64                    `json:"observed"`
	Dropped           uint64                    `json:"dropped"`
	MissingIdentity   uint64                    `json:"missing_identity"`
	PersistenceErrors uint64                    `json:"persistence_errors"`
	Raised            uint64                    `json:"raised"`
	Recovered         uint64                    `json:"recovered"`
	QueueDepth        int                       `json:"queue_depth"`
	Pending           int64                     `json:"pending"`
	OldestPendingAt   int64                     `json:"oldest_pending_at"`
	Failed            int64                     `json:"failed"`
}

type hardFailureSample struct {
	Identity          hardfailure.Identity
	Proof             hardfailure.Proof
	Hard, Success     bool
	generation        uint64
	contextGeneration uint64
	ruleGeneration    uint64
}

type thresholdState struct {
	proofGeneration uint64
	proofs          []hardfailure.Proof
	active          *hardfailure.Alert
	pending         *hardfailure.Alert
	lastFailureAt   int64
	failedWrites    int
	retryAt         time.Time
}

type thresholdShard struct {
	// Only the shard worker accesses the persistence queue and its backoff.
	writes                     []*thresholdState
	writeFailures              int
	nextWrite                  time.Time
	mu                         sync.Mutex
	generation                 uint64
	queue                      chan hardFailureSample
	states                     map[string]*thresholdState
	processedGeneration        uint64
	processedContextGeneration uint64
}

type thresholdCollector struct {
	liveRule                                                         bool
	rule                                                             hardfailure.Rule
	node, continuity                                                 string
	shards                                                           [8]thresholdShard
	observed, dropped, missing, persistenceErrors, raised, recovered atomic.Uint64
	contextLoss                                                      atomic.Uint64
}

var hardFailureCollector atomic.Pointer[thresholdCollector]
var hardFailureHealth = struct {
	sync.RWMutex
	mode, err string
	ready     bool
}{}

func newThresholdCollector(rule hardfailure.Rule, legacySource, node string, active []hardfailure.Alert) (*thresholdCollector, error) {
	if !rule.Valid() || !hardfailure.ValidNode(node) {
		return nil, errors.New("invalid threshold collector identity or rule")
	}
	c := &thresholdCollector{rule: rule, node: node, continuity: uuid.NewString()}
	for i := range c.shards {
		c.shards[i].queue = make(chan hardFailureSample, 256)
		c.shards[i].states = map[string]*thresholdState{}
	}
	for _, a := range active {
		if a.Node != node || (a.Contract == hardfailure.LegacyContract && a.Source != legacySource) {
			continue
		}
		// Match new samples by node while retaining the original alert for recovery.
		identity := a.Identity
		identity.Source = node
		key := identity.Key()
		shard := c.shard(key)
		if shard.states[key] != nil {
			return nil, errors.New("overlapping active threshold alert identities")
		}
		if len(shard.states) >= 1024 {
			return nil, errors.New("threshold collector active capacity exceeded")
		}
		copy := a
		shard.states[key] = &thresholdState{active: &copy, lastFailureAt: time.Now().UnixMilli()}
	}
	return c, nil
}

func (c *thresholdCollector) shard(key string) *thresholdShard {
	h := fnv.New32a()
	_, _ = h.Write([]byte(key))
	return &c.shards[h.Sum32()%uint32(len(c.shards))]
}

func (c *thresholdCollector) enqueue(sample hardFailureSample) {
	s := c.shard(sample.Identity.Key())
	s.mu.Lock()
	defer s.mu.Unlock()
	sample.generation = s.generation
	sample.contextGeneration = c.contextLoss.Load()
	sample.Proof.EndedAt = time.Now().UnixMilli()
	select {
	case s.queue <- sample:
		c.observed.Add(1)
	default:
		s.generation++
		c.dropped.Add(1)
	}
}

// HardFailureAttempt freezes the resource identity before the upstream request.
type HardFailureAttempt struct {
	ruleGeneration uint64
	collector      *thresholdCollector
	identity       hardfailure.Identity
	known          bool
}

func BeginHardFailureAttempt(ch *model.Channel, name string) HardFailureAttempt {
	c := hardFailureCollector.Load()
	if c == nil {
		return HardFailureAttempt{}
	}
	identity, ok := model.HardFailureAlertIdentity(ch, name, c.node, c.node)
	return HardFailureAttempt{ruleGeneration: c.currentRule().Generation, collector: c, identity: identity, known: ok}
}

func (a HardFailureAttempt) Observe(attemptID string, started time.Time, class string, status int) {
	c := a.collector
	if c == nil || c != hardFailureCollector.Load() {
		return
	}
	if !a.known {
		c.missing.Add(1)
		c.contextLoss.Add(1)
		return
	}
	c.enqueue(hardFailureSample{ruleGeneration: a.ruleGeneration, Identity: a.identity, Proof: hardfailure.Proof{AttemptID: attemptID, StartedAt: started.UnixMilli(), Status: status}, Hard: class == "upstream_failure" && hardfailure.IsHardStatus(status), Success: class == "success" && status >= 200 && status < 300})
}

func (c *thresholdCollector) commit(ctx context.Context, s *thresholdShard, state *thresholdState) bool {
	if err := model.SaveHardFailureAlert(ctx, *state.pending); err != nil {
		c.persistenceErrors.Add(1)
		now := time.Now()
		state.failedWrites++
		state.retryAt = now.Add(model.ResourceEventRetryDelay(state.failedWrites))
		s.writeFailures++
		s.nextWrite = now.Add(model.ResourceEventRetryDelay(s.writeFailures))
		return false
	}
	if state.pending.Kind == "raised" {
		c.raised.Add(1)
	} else {
		c.recovered.Add(1)
		state.active = nil
	}
	state.pending = nil
	state.failedWrites, state.retryAt = 0, time.Time{}
	s.writeFailures, s.nextWrite = 0, time.Time{}
	return true
}

// A transition enters the queue once. Incoming observations never retry it.
func (c *thresholdCollector) persistTransition(ctx context.Context, s *thresholdShard, state *thresholdState) {
	if len(s.writes) == 0 && c.commit(ctx, s, state) {
		return
	}
	s.writes = append(s.writes, state)
}

// Rotate deferred states so a single unavailable identity cannot monopolize retries.
func (c *thresholdCollector) retryWrites(ctx context.Context, s *thresholdShard, budget int) {
	now := time.Now()
	if now.Before(s.nextWrite) {
		return
	}
	for remaining := len(s.writes); remaining > 0 && budget > 0 && ctx.Err() == nil; remaining-- {
		state := s.writes[0]
		s.writes[0] = nil
		s.writes = s.writes[1:]
		if time.Now().Before(state.retryAt) {
			s.writes = append(s.writes, state)
			continue
		}
		budget--
		if !c.commit(ctx, s, state) {
			s.writes = append(s.writes, state)
			return
		}
		if time.Since(now) >= time.Second {
			return
		}
	}
}

func (c *thresholdCollector) currentRule() config.HardFailureRuleSnapshot {
	if c.liveRule {
		return config.CurrentHardFailureRule()
	}
	return config.HardFailureRuleSnapshot{Rule: c.rule}
}

func (c *thresholdCollector) process(ctx context.Context, s *thresholdShard, sample hardFailureSample) {
	s.mu.Lock()
	generation := s.generation
	s.mu.Unlock()
	contextGeneration := c.contextLoss.Load()
	if generation != s.processedGeneration || contextGeneration != s.processedContextGeneration {
		for key, state := range s.states {
			state.proofs = nil
			if state.active != nil {
				state.lastFailureAt = max(state.lastFailureAt, time.Now().UnixMilli())
			}
			if state.active == nil && state.pending == nil {
				delete(s.states, key)
			}
		}
		s.processedGeneration = generation
		s.processedContextGeneration = contextGeneration
	}
	if sample.generation != generation || sample.contextGeneration != contextGeneration {
		return
	}
	key := sample.Identity.Key()
	state := s.states[key]
	snapshot := c.currentRule()
	if sample.ruleGeneration != snapshot.Generation && (state == nil || state.active == nil) {
		return
	}
	if _, err := uuid.Parse(sample.Proof.AttemptID); err != nil || !sample.Identity.Valid() || sample.Proof.StartedAt <= 0 || sample.Proof.EndedAt < sample.Proof.StartedAt {
		if state != nil {
			state.proofs = nil
			state.lastFailureAt = max(state.lastFailureAt, time.Now().UnixMilli())
		}
		c.dropped.Add(1)
		return
	}
	if state == nil {
		if !sample.Hard {
			return
		}
		if len(s.states) >= 1024 {
			for key, old := range s.states {
				if old.active == nil && old.pending == nil {
					delete(s.states, key)
				}
			}
			c.dropped.Add(1)
			return
		}
		state = &thresholdState{}
		s.states[key] = state
	}
	if state.pending != nil {
		state.proofs = nil
		state.lastFailureAt = max(state.lastFailureAt, sample.Proof.EndedAt)
		c.dropped.Add(1)
		return
	}
	if state.active != nil {
		if sample.Hard {
			state.lastFailureAt = max(state.lastFailureAt, sample.Proof.EndedAt)
		}
		if sample.Success && sample.Proof.StartedAt > max(state.active.RaisedAt, state.lastFailureAt) {
			a := *state.active
			a.Kind, a.Sequence, a.EventID = "recovered", 2, hardfailure.EventID(a.EpisodeID, 2)
			a.ObservedAt = sample.Proof.EndedAt
			a.Evidence = []hardfailure.Proof{sample.Proof}
			state.pending = &a
			c.persistTransition(ctx, s, state)
		}
		return
	}
	if !sample.Hard {
		delete(s.states, key)
		return
	}
	if state.proofGeneration != snapshot.Generation {
		state.proofs = nil
		state.proofGeneration = snapshot.Generation
	}
	rule := snapshot.Rule
	if len(state.proofs) > 0 {
		last := state.proofs[len(state.proofs)-1]
		if sample.Proof.EndedAt < last.EndedAt {
			state.proofs = nil
		} else {
			cutoff := sample.Proof.EndedAt - int64(rule.WindowSeconds)*1000
			for len(state.proofs) > 0 && state.proofs[0].EndedAt < cutoff {
				state.proofs = state.proofs[1:]
			}
		}
		for _, p := range state.proofs {
			if p.AttemptID == sample.Proof.AttemptID {
				return
			}
		}
	}
	state.proofs = append(state.proofs, sample.Proof)
	if len(state.proofs) < rule.Failures {
		return
	}
	a := hardfailure.Alert{Contract: hardfailure.Contract, Identity: sample.Identity, EpisodeID: uuid.NewString(), ContinuityID: c.continuity, Kind: "raised", Sequence: 1, Rule: rule, RuleFingerprint: rule.Fingerprint(), FirstFailureAt: state.proofs[0].EndedAt, RaisedAt: sample.Proof.EndedAt, ObservedAt: sample.Proof.EndedAt, Evidence: append([]hardfailure.Proof(nil), state.proofs...)}
	a.EventID = hardfailure.EventID(a.EpisodeID, 1)
	state.active, state.pending = &a, &a
	state.lastFailureAt = a.RaisedAt
	state.proofs = nil
	c.persistTransition(ctx, s, state)
}

func (c *thresholdCollector) runShard(ctx context.Context, s *thresholdShard) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case sample := <-s.queue:
			c.process(ctx, s, sample)
		case <-ticker.C:
			c.retryWrites(ctx, s, 4)
			rule := c.currentRule().Rule
			for key, state := range s.states {
				if state.active == nil && state.pending == nil && (len(state.proofs) == 0 || time.Now().UnixMilli()-state.proofs[len(state.proofs)-1].EndedAt > int64(rule.WindowSeconds)*1000) {
					delete(s.states, key)
				}
			}
		case <-ctx.Done():
			flush, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			for len(s.queue) > 0 && flush.Err() == nil {
				c.process(flush, s, <-s.queue)
			}
			// Give pending transitions one last chance within the shutdown deadline.
			for _, state := range s.writes {
				if flush.Err() != nil || !c.commit(flush, s, state) {
					break
				}
			}
			cancel()
			return
		}
	}
}

func RunHardFailureAlerts(ctx context.Context) {
	defer func() { hardFailureHealth.Lock(); hardFailureHealth.ready = false; hardFailureHealth.Unlock() }()
	mode, err := hardfailure.Mode(os.Getenv)
	hardFailureHealth.Lock()
	hardFailureHealth.mode = mode
	hardFailureHealth.err = ""
	hardFailureHealth.ready = false
	hardFailureHealth.Unlock()
	if err == nil && mode == "threshold" {
		rule := config.CurrentHardFailureRule().Rule
		var active []hardfailure.Alert
		if err == nil {
			active, err = model.LoadActiveHardFailureAlerts(ctx)
		}
		var collector *thresholdCollector
		source := os.Getenv("ROUTING_PROTECTION_SOURCE")
		if source == "" {
			source = "talen"
		}
		if err == nil && (os.Getenv("RESOURCE_CATALOG_NOTIFY_URL") == "" || os.Getenv("METRIC_AUTHORIZATION") == "") {
			err = errors.New("threshold reporting requires resource target and service credential")
		}
		if err == nil {
			collector, err = newThresholdCollector(rule, source, os.Getenv("NODE_NAME"), active)
		}
		if err == nil {
			collector.liveRule = true
			hardFailureCollector.Store(collector)
			hardFailureHealth.Lock()
			hardFailureHealth.ready = true
			hardFailureHealth.Unlock()
			var wg sync.WaitGroup
			for i := range collector.shards {
				wg.Add(1)
				go func(s *thresholdShard) { defer wg.Done(); collector.runShard(ctx, s) }(&collector.shards[i])
			}
			<-ctx.Done()
			hardFailureCollector.CompareAndSwap(collector, nil)
			wg.Wait()
			return
		}
	}
	if err != nil {
		log.Printf("hard failure alerts unavailable: %v", err)
		hardFailureHealth.Lock()
		hardFailureHealth.err = err.Error()
		hardFailureHealth.Unlock()
	}
}

func HardFailureAlertsHealth() HardFailureAlertHealth {
	hardFailureHealth.RLock()
	h := HardFailureAlertHealth{Mode: hardFailureHealth.mode, Ready: hardFailureHealth.ready, Error: hardFailureHealth.err}
	hardFailureHealth.RUnlock()
	h.Delivery = hardFailureDeliveryStatus.snapshot()
	if c := hardFailureCollector.Load(); c != nil {
		h.Observed, h.Dropped, h.MissingIdentity = c.observed.Load(), c.dropped.Load(), c.missing.Load()
		h.PersistenceErrors, h.Raised, h.Recovered = c.persistenceErrors.Load(), c.raised.Load(), c.recovered.Load()
		for i := range c.shards {
			h.QueueDepth += len(c.shards[i].queue)
		}
	}
	fillHardFailureAlertCounts(&h)
	return h
}

// Decode only persisted alerts; never rebuild payloads during transport retry.
func decodeHardFailureAlert(raw string) (hardfailure.Alert, error) {
	var a hardfailure.Alert
	if err := json.Unmarshal([]byte(raw), &a); err != nil {
		return a, err
	}
	return a, a.Validate(time.Now())
}
