package model

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"gorm.io/gorm"
)

// sqliteWriterPool queues writers before they acquire SQLite connections. Reads
// outside transactions and explicit read snapshots retain WAL concurrency.
type sqliteWriterPool struct {
	*sql.DB
	writer                                                                    chan struct{}
	waiters                                                                   chan struct{}
	waiting, peak, acquisitions, rejected, cancelled, waitNanos, maxWaitNanos atomic.Int64
	journalDirectory                                                          string
}

func (p *sqliteWriterPool) GetDBConn() (*sql.DB, error) { return p.DB, nil }

func (p *sqliteWriterPool) acquire(ctx context.Context) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	started := time.Now()
	defer func() {
		elapsed := time.Since(started).Nanoseconds()
		p.waitNanos.Add(elapsed)
		for old := p.maxWaitNanos.Load(); elapsed > old; old = p.maxWaitNanos.Load() {
			if p.maxWaitNanos.CompareAndSwap(old, elapsed) {
				break
			}
		}
	}()
	release := func() { <-p.writer }
	select {
	case p.writer <- struct{}{}:
		p.acquisitions.Add(1)
		return release, nil
	default:
	}
	select {
	case p.waiters <- struct{}{}:
	default:
		p.rejected.Add(1)
		return nil, ErrSQLiteWriterOverloaded
	}
	current := p.waiting.Add(1)
	for old := p.peak.Load(); current > old; old = p.peak.Load() {
		if p.peak.CompareAndSwap(old, current) {
			break
		}
	}
	defer func() { p.waiting.Add(-1); <-p.waiters }()
	wait, cancel := context.WithTimeout(ctx, time.Duration(sqliteBusyTimeoutMs())*time.Millisecond)
	defer cancel()
	select {
	case p.writer <- struct{}{}:
		p.acquisitions.Add(1)
		return release, nil
	case <-wait.Done():
		p.cancelled.Add(1)
		return nil, wait.Err()
	}
}

func (p *sqliteWriterPool) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	release, err := p.acquire(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	return p.DB.ExecContext(ctx, query, args...)
}

func (p *sqliteWriterPool) BeginTx(ctx context.Context, opts *sql.TxOptions) (gorm.ConnPool, error) {
	if opts != nil && opts.ReadOnly {
		return p.DB.BeginTx(ctx, opts)
	}
	release, err := p.acquire(ctx)
	if err != nil {
		return nil, err
	}
	tx, err := p.DB.BeginTx(ctx, opts)
	if err != nil {
		release()
		return nil, err
	}
	wrapped := &sqliteWriterTx{Tx: tx, release: release, done: make(chan struct{})}
	if ctx.Done() != nil {
		go func() {
			select {
			case <-ctx.Done():
				_ = wrapped.Rollback()
			case <-wrapped.done:
			}
		}()
	}
	return wrapped, nil
}

// readSnapshot avoids reserving the SQLite writer while reading one snapshot.
// Callers must keep the entire callback free of writes.
func readSnapshot(db *gorm.DB, fn func(*gorm.DB) error) error {
	return db.Transaction(fn, &sql.TxOptions{ReadOnly: true})
}

type sqliteWriterTx struct {
	*sql.Tx
	once    sync.Once
	release func()
	done    chan struct{}
}

func (tx *sqliteWriterTx) finish() {
	tx.once.Do(func() { tx.release(); close(tx.done) })
}

func (tx *sqliteWriterTx) Commit() error   { defer tx.finish(); return tx.Tx.Commit() }
func (tx *sqliteWriterTx) Rollback() error { defer tx.finish(); return tx.Tx.Rollback() }

func coordinateSQLiteWriters(db *gorm.DB, dsn string) error {
	pool, err := db.DB()
	if err != nil {
		return err
	}
	limit := 256
	if value, err := strconv.Atoi(os.Getenv("STARHUB_SQLITE_WRITER_MAX_WAITERS")); err == nil && value >= 1 && value <= 65536 {
		limit = value
	}
	coordinated := &sqliteWriterPool{DB: pool, writer: make(chan struct{}, 1), waiters: make(chan struct{}, limit), journalDirectory: sqliteRequestJournalDirectory(dsn)}
	db.ConnPool, db.Statement.ConnPool = coordinated, coordinated
	return nil
}

var ErrSQLiteWriterOverloaded = errors.New("SQLite writer waiting capacity exceeded")

type SQLiteWriterHealth struct {
	Enabled      bool  `json:"enabled"`
	Limit        int   `json:"waiting_limit"`
	Waiting      int64 `json:"waiting"`
	Peak         int64 `json:"peak_waiting"`
	Acquisitions int64 `json:"acquisitions"`
	Rejected     int64 `json:"capacity_rejected"`
	Cancelled    int64 `json:"cancelled_or_timed_out"`
	WaitMS       int64 `json:"total_wait_ms"`
	MaxWaitMS    int64 `json:"max_wait_ms"`
}

func SQLiteWriterStatus() SQLiteWriterHealth {
	if DB == nil {
		return SQLiteWriterHealth{}
	}
	p, ok := DB.ConnPool.(*sqliteWriterPool)
	if !ok {
		return SQLiteWriterHealth{}
	}
	return SQLiteWriterHealth{Enabled: true, Limit: cap(p.waiters), Waiting: p.waiting.Load(), Peak: p.peak.Load(), Acquisitions: p.acquisitions.Load(), Rejected: p.rejected.Load(), Cancelled: p.cancelled.Load(), WaitMS: p.waitNanos.Load() / int64(time.Millisecond), MaxWaitMS: p.maxWaitNanos.Load() / int64(time.Millisecond)}
}
