package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"toolbox/core"
)

// Later's queue (Phase 28 Part B §B2.5, migration 0015 `later_items`).

// LaterItem is one thing to read, watch or try.
type LaterItem struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"` // link | video | pdf | file | note
	Title string `json:"title"`
	URL   string `json:"url"`
	Path  string `json:"path"`
	State string `json:"state"` // todo | doing | done
	Note  string `json:"note"`
	// PositionMs is how far into a video or audio file the user got.
	PositionMs int64 `json:"positionMs"`
	// Project is a Workbench project's ID ("" = none).
	Project string `json:"project"`
	// SnoozeUntil hides the item from the list until then (Unix ms, 0 = not snoozed).
	SnoozeUntil int64 `json:"snoozeUntil"`
	CreatedAt   int64 `json:"createdAt"`
	UpdatedAt   int64 `json:"updatedAt"`
}

// LaterStore reads and writes later_items.
type LaterStore struct{ d *DB }

// LaterStore returns the store for Later's queue.
func (d *DB) LaterStore() *LaterStore { return &LaterStore{d: d} }

const laterCols = `id, kind, title, url, path, state, note, position_ms, project, snooze_until, created_at, updated_at`

func scanLater(sc interface{ Scan(...any) error }) (LaterItem, error) {
	var it LaterItem
	err := sc.Scan(&it.ID, &it.Kind, &it.Title, &it.URL, &it.Path, &it.State, &it.Note, &it.PositionMs,
		&it.Project, &it.SnoozeUntil, &it.CreatedAt, &it.UpdatedAt)
	return it, err
}

// List returns every item, most recently touched first.
func (s *LaterStore) List(ctx context.Context) ([]LaterItem, error) {
	rows, err := s.d.ro.QueryContext(ctx, `SELECT `+laterCols+` FROM later_items ORDER BY updated_at DESC, id`)
	if err != nil {
		return nil, fmt.Errorf("list later items: %w", err)
	}
	defer rows.Close()
	out := []LaterItem{}
	for rows.Next() {
		it, err := scanLater(rows)
		if err != nil {
			return nil, fmt.Errorf("scan later item: %w", err)
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// Get returns one item, or a CodeNotFound error.
func (s *LaterStore) Get(ctx context.Context, id string) (LaterItem, error) {
	it, err := scanLater(s.d.ro.QueryRowContext(ctx, `SELECT `+laterCols+` FROM later_items WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return LaterItem{}, core.Errorf(core.CodeNotFound, "That item is gone")
	}
	if err != nil {
		return LaterItem{}, fmt.Errorf("get later item: %w", err)
	}
	return it, nil
}

// Put inserts or replaces an item.
func (s *LaterStore) Put(ctx context.Context, it LaterItem) error {
	_, err := s.d.sql.ExecContext(ctx, `INSERT INTO later_items(`+laterCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, title=excluded.title, url=excluded.url, path=excluded.path,
		  state=excluded.state, note=excluded.note, position_ms=excluded.position_ms, project=excluded.project,
		  snooze_until=excluded.snooze_until, updated_at=excluded.updated_at`,
		it.ID, it.Kind, it.Title, it.URL, it.Path, it.State, it.Note, it.PositionMs, it.Project, it.SnoozeUntil, it.CreatedAt, it.UpdatedAt)
	if err != nil {
		return fmt.Errorf("put later item: %w", err)
	}
	return nil
}

// Delete removes items.
func (s *LaterStore) Delete(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	q := `DELETE FROM later_items WHERE id IN (?` + strings.Repeat(",?", len(ids)-1) + `)`
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	if _, err := s.d.sql.ExecContext(ctx, q, args...); err != nil {
		return fmt.Errorf("delete later items: %w", err)
	}
	return nil
}

// FindOpen returns an item that isn't done and has this URL or path, if any
// (used to avoid queueing the same thing twice).
func (s *LaterStore) FindOpen(ctx context.Context, url, path string) (LaterItem, bool, error) {
	if url == "" && path == "" {
		return LaterItem{}, false, nil
	}
	it, err := scanLater(s.d.ro.QueryRowContext(ctx,
		`SELECT `+laterCols+` FROM later_items WHERE state != 'done' AND ((? != '' AND url = ?) OR (? != '' AND path = ?)) LIMIT 1`,
		url, url, path, path))
	if errors.Is(err, sql.ErrNoRows) {
		return LaterItem{}, false, nil
	}
	if err != nil {
		return LaterItem{}, false, fmt.Errorf("find later item: %w", err)
	}
	return it, true, nil
}
