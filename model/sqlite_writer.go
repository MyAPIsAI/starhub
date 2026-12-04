package model

import (
	"context"
	"database/sql"
	"sync"
	"time"

	"gorm.io/gorm"
)

// sqliteWriterPool queues writers before they acquire SQLite connections. Reads
// outside transactions and explicit read snapshots retain WAL concurrency.
type sqliteWriterPool struct {
	*sql.DB
	writer           chan struct{}
	journalDirectory string
}

func (p *sqliteWriterPool) GetDBConn() (*sql.DB, error) { return p.DB, nil }

func (p *sqliteWriterPool) acquire(ctx context.Context) (func(), error) {
	wait, cancel := context.WithTimeout(ctx, time.Duration(sqliteBusyTimeoutMs())*time.Millisecond)
	defer cancel()
	select {
	case p.writer <- struct{}{}:
		return func() { <-p.writer }, nil
	case <-wait.Done():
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
	coordinated := &sqliteWriterPool{DB: pool, writer: make(chan struct{}, 1), journalDirectory: sqliteRequestJournalDirectory(dsn)}
	db.ConnPool, db.Statement.ConnPool = coordinated, coordinated
	return nil
}
