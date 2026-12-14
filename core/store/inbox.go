package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"toolbox/core"
)

// Inbox storage (Phase 28 Part B §B2.1), backed by migration 0015
// (inbox_items). The notes an item is routed to are plain files; this table
// only remembers what was captured and where it went.

// InboxKind is what a captured item is.
type InboxKind string

const (
	InboxText  InboxKind = "text"
	InboxLink  InboxKind = "link"
	InboxFile  InboxKind = "file"
	InboxClip  InboxKind = "clip"
	InboxVoice InboxKind = "voice"
)

// Valid reports whether k is one of the five kinds the table accepts.
func (k InboxKind) Valid() bool {
	switch k {
	case InboxText, InboxLink, InboxFile, InboxClip, InboxVoice:
		return true
	}
	return false
}

// InboxItem is one captured thing. Times are Unix milliseconds; DoneAt 0 means
// the item is still open (not yet sorted).
type InboxItem struct {
	ID        string    `json:"id"`
	Kind      InboxKind `json:"kind"`
	Text      string    `json:"text"`
	Path      string    `json:"path"`    // a file or voice memo copied into <library>/Inbox/
	URL       string    `json:"url"`     // a link
	Source    string    `json:"source"`  // "popup", "window", "pipeline", "clipboard", "voice"…
	Project   string    `json:"project"` // the "For:" project (free text for now)
	CreatedAt int64     `json:"createdAt"`
	DoneAt    int64     `json:"doneAt"`
	// RoutedTo says where a sorted item went: "note:<path>", "project:<name>",
	// "later", "board" or "discard". Later and Boards pick up "later"/"board".
	RoutedTo string `json:"routedTo"`
}

const inboxCols = `id, kind, text, path, url, source, project, created_at, done_at, routed_to`

func scanInbox(sc interface{ Scan(...any) error }) (InboxItem, error) {
	var it InboxItem
	var kind string
	err := sc.Scan(&it.ID, &kind, &it.Text, &it.Path, &it.URL, &it.Source, &it.Project, &it.CreatedAt, &it.DoneAt, &it.RoutedTo)
	it.Kind = InboxKind(kind)
	return it, err
}

// AddInboxItem inserts it, filling ID and CreatedAt when they are empty, and
// returns the stored item.
func (d *DB) AddInboxItem(ctx context.Context, it InboxItem) (InboxItem, error) {
	if !it.Kind.Valid() {
		return InboxItem{}, core.ValidationError("That can't go in the Inbox", nil)
	}
	if it.ID == "" {
		it.ID = core.NewID()
	}
	if it.CreatedAt == 0 {
		it.CreatedAt = core.NowMillis()
	}
	_, err := d.sql.ExecContext(ctx, `INSERT INTO inbox_items (`+inboxCols+`) VALUES (?,?,?,?,?,?,?,?,?,?)`,
		it.ID, string(it.Kind), it.Text, it.Path, it.URL, it.Source, it.Project, it.CreatedAt, it.DoneAt, it.RoutedTo)
	if err != nil {
		return InboxItem{}, fmt.Errorf("add inbox item: %w", err)
	}
	return it, nil
}

// GetInboxItem returns one item, or CodeNotFound.
func (d *DB) GetInboxItem(ctx context.Context, id string) (InboxItem, error) {
	it, err := scanInbox(d.ro.QueryRowContext(ctx, `SELECT `+inboxCols+` FROM inbox_items WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return InboxItem{}, core.Errorf(core.CodeNotFound, "That Inbox item is gone")
	}
	if err != nil {
		return InboxItem{}, fmt.Errorf("get inbox item %s: %w", id, err)
	}
	return it, nil
}

// InboxItems lists items newest first. open = only the ones not sorted yet;
// otherwise every item, sorted ones included. limit ≤ 0 means 500.
func (d *DB) InboxItems(ctx context.Context, open bool, limit int) ([]InboxItem, error) {
	if limit <= 0 || limit > 5000 {
		limit = 500
	}
	q := `SELECT ` + inboxCols + ` FROM inbox_items`
	if open {
		q += ` WHERE done_at = 0`
	}
	q += ` ORDER BY created_at DESC, id DESC LIMIT ?`
	rows, err := d.ro.QueryContext(ctx, q, limit)
	if err != nil {
		return nil, fmt.Errorf("list inbox: %w", err)
	}
	defer rows.Close()
	out := []InboxItem{}
	for rows.Next() {
		it, err := scanInbox(rows)
		if err != nil {
			return nil, fmt.Errorf("scan inbox item: %w", err)
		}
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list inbox: %w", err)
	}
	return out, nil
}

// InboxItemsByID returns the items that exist, in the order of ids.
func (d *DB) InboxItemsByID(ctx context.Context, ids []string) ([]InboxItem, error) {
	out := make([]InboxItem, 0, len(ids))
	for _, id := range ids {
		it, err := d.GetInboxItem(ctx, id)
		if err != nil {
			if ae := core.AsAppError(err); ae != nil && ae.Code == core.CodeNotFound {
				continue
			}
			return nil, err
		}
		out = append(out, it)
	}
	return out, nil
}

// OpenInboxCount is how many items are waiting to be sorted.
func (d *DB) OpenInboxCount(ctx context.Context) (int, error) {
	var n int
	if err := d.ro.QueryRowContext(ctx, `SELECT COUNT(*) FROM inbox_items WHERE done_at = 0`).Scan(&n); err != nil {
		return 0, fmt.Errorf("count inbox: %w", err)
	}
	return n, nil
}

// UpdateInboxText replaces an item's text (a transcribed memo).
func (d *DB) UpdateInboxText(ctx context.Context, id, text string) error {
	res, err := d.sql.ExecContext(ctx, `UPDATE inbox_items SET text = ? WHERE id = ?`, text, id)
	if err != nil {
		return fmt.Errorf("update inbox text: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return core.Errorf(core.CodeNotFound, "That Inbox item is gone")
	}
	return nil
}

// RouteInboxItems marks the open items among ids as sorted at doneAt, with
// routedTo and (when project is non-empty) the project. It returns how many
// changed. Already sorted items are left alone.
func (d *DB) RouteInboxItems(ctx context.Context, ids []string, routedTo, project string, doneAt int64) (int, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("route inbox: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	changed := 0
	for _, id := range ids {
		q := `UPDATE inbox_items SET done_at = ?, routed_to = ?`
		args := []any{doneAt, routedTo}
		if project != "" {
			q += `, project = ?`
			args = append(args, project)
		}
		q += ` WHERE id = ? AND done_at = 0`
		args = append(args, id)
		res, err := tx.ExecContext(ctx, q, args...)
		if err != nil {
			return 0, fmt.Errorf("route inbox item: %w", err)
		}
		n, _ := res.RowsAffected()
		changed += int(n)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("route inbox: %w", err)
	}
	return changed, nil
}

// InboxRoutedTo lists the sorted items routed to a destination kind ("later",
// "board", "project", "note"…) that match the prefix, newest first. Later and
// Boards use it to pick up what Inbox sent them.
func (d *DB) InboxRoutedTo(ctx context.Context, prefix string, limit int) ([]InboxItem, error) {
	if limit <= 0 || limit > 5000 {
		limit = 500
	}
	esc := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(prefix)
	rows, err := d.ro.QueryContext(ctx, `SELECT `+inboxCols+` FROM inbox_items WHERE done_at > 0 AND routed_to LIKE ? ESCAPE '\' ORDER BY done_at DESC, id DESC LIMIT ?`, esc+"%", limit)
	if err != nil {
		return nil, fmt.Errorf("inbox routed: %w", err)
	}
	defer rows.Close()
	out := []InboxItem{}
	for rows.Next() {
		it, err := scanInbox(rows)
		if err != nil {
			return nil, fmt.Errorf("scan inbox item: %w", err)
		}
		out = append(out, it)
	}
	return out, rows.Err()
}
