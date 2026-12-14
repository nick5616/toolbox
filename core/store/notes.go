package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"toolbox/core/notes"
)

// The Notebook index (Phase 28 Part B §B2.2; tables notes, note_links and
// note_tags, migration 0015). The notes themselves are Markdown files.

var _ notes.Store = (*DB)(nil)

// ApplyNotes implements notes.Store.
func (d *DB) ApplyNotes(ctx context.Context, upsert []notes.Entry, remove []string) error {
	if len(upsert) == 0 && len(remove) == 0 {
		return nil
	}
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("apply notes: %w", err)
	}
	defer tx.Rollback()
	drop := func(path string) error {
		for _, q := range []string{
			`DELETE FROM note_links WHERE src = ?`,
			`DELETE FROM note_tags WHERE note = ?`,
		} {
			if _, err := tx.ExecContext(ctx, q, path); err != nil {
				return err
			}
		}
		return nil
	}
	for _, p := range remove {
		if err := drop(p); err != nil {
			return fmt.Errorf("remove note: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM notes WHERE path = ?`, p); err != nil {
			return fmt.Errorf("remove note: %w", err)
		}
	}
	for _, e := range upsert {
		if err := drop(e.Path); err != nil {
			return fmt.Errorf("replace note: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO notes (path, title, mtime, size, daily) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(path) DO UPDATE SET title = excluded.title, mtime = excluded.mtime, size = excluded.size, daily = excluded.daily`,
			e.Path, e.Title, e.MTime, e.Size, e.Daily); err != nil {
			return fmt.Errorf("upsert note: %w", err)
		}
		for _, l := range e.Links {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO note_links (src, target, kind, heading) VALUES (?, ?, ?, ?)`,
				e.Path, l.Target, l.Kind, l.Heading); err != nil {
				return fmt.Errorf("insert note link: %w", err)
			}
		}
		for _, t := range e.Tags {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO note_tags (note, tag) VALUES (?, ?)`, e.Path, t); err != nil {
				return fmt.Errorf("insert note tag: %w", err)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("apply notes: %w", err)
	}
	return nil
}

func scanNoteRows(rows *sql.Rows) ([]notes.Row, error) {
	out := []notes.Row{}
	for rows.Next() {
		var r notes.Row
		if err := rows.Scan(&r.Path, &r.Title, &r.MTime, &r.Size, &r.Daily); err != nil {
			return nil, fmt.Errorf("scan note: %w", err)
		}
		r.Tags = []string{}
		out = append(out, r)
	}
	return out, rows.Err()
}

// attachTags fills Tags of rows with one query.
func (d *DB) attachTags(ctx context.Context, rs []notes.Row) error {
	if len(rs) == 0 {
		return nil
	}
	rows, err := d.ro.QueryContext(ctx, `SELECT note, tag FROM note_tags ORDER BY tag`)
	if err != nil {
		return fmt.Errorf("note tags: %w", err)
	}
	defer rows.Close()
	by := map[string][]string{}
	for rows.Next() {
		var n, t string
		if err := rows.Scan(&n, &t); err != nil {
			return fmt.Errorf("scan note tag: %w", err)
		}
		by[n] = append(by[n], t)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range rs {
		if t := by[rs[i].Path]; t != nil {
			rs[i].Tags = t
		}
	}
	return nil
}

const noteCols = `path, title, mtime, size, daily`

// Notes implements notes.Store.
func (d *DB) Notes(ctx context.Context) ([]notes.Row, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT `+noteCols+` FROM notes ORDER BY title COLLATE NOCASE, path`)
	if err != nil {
		return nil, fmt.Errorf("list notes: %w", err)
	}
	rs, err := scanNoteRows(rows)
	rows.Close()
	if err != nil {
		return nil, err
	}
	return rs, d.attachTags(ctx, rs)
}

// Note implements notes.Store.
func (d *DB) Note(ctx context.Context, path string) (notes.Row, bool, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT `+noteCols+` FROM notes WHERE path = ?`, path)
	if err != nil {
		return notes.Row{}, false, fmt.Errorf("note: %w", err)
	}
	rs, err := scanNoteRows(rows)
	rows.Close()
	if err != nil || len(rs) == 0 {
		return notes.Row{}, false, err
	}
	trows, err := d.ro.QueryContext(ctx, `SELECT tag FROM note_tags WHERE note = ? ORDER BY tag`, path)
	if err != nil {
		return notes.Row{}, false, fmt.Errorf("note tags: %w", err)
	}
	defer trows.Close()
	for trows.Next() {
		var t string
		if err := trows.Scan(&t); err != nil {
			return notes.Row{}, false, fmt.Errorf("scan note tag: %w", err)
		}
		rs[0].Tags = append(rs[0].Tags, t)
	}
	return rs[0], true, trows.Err()
}

// BacklinkSources implements notes.Store.
func (d *DB) BacklinkSources(ctx context.Context, targets []string) ([]string, error) {
	if len(targets) == 0 {
		return []string{}, nil
	}
	ph := strings.TrimSuffix(strings.Repeat("?,", len(targets)), ",")
	args := make([]any, len(targets))
	for i, t := range targets {
		args[i] = t
	}
	rows, err := d.ro.QueryContext(ctx, `SELECT DISTINCT src FROM note_links WHERE kind = 'link' AND target IN (`+ph+`) ORDER BY src`, args...)
	if err != nil {
		return nil, fmt.Errorf("backlinks: %w", err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, fmt.Errorf("scan backlink: %w", err)
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// LinksFrom implements notes.Store.
func (d *DB) LinksFrom(ctx context.Context, path string) ([]notes.Link, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT target, kind, heading FROM note_links WHERE src = ? ORDER BY kind, target`, path)
	if err != nil {
		return nil, fmt.Errorf("note links: %w", err)
	}
	defer rows.Close()
	out := []notes.Link{}
	for rows.Next() {
		var l notes.Link
		if err := rows.Scan(&l.Target, &l.Kind, &l.Heading); err != nil {
			return nil, fmt.Errorf("scan note link: %w", err)
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// Tags implements notes.Store.
func (d *DB) Tags(ctx context.Context) ([]notes.TagCount, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT tag, COUNT(*) FROM note_tags GROUP BY tag ORDER BY COUNT(*) DESC, tag`)
	if err != nil {
		return nil, fmt.Errorf("note tag counts: %w", err)
	}
	defer rows.Close()
	out := []notes.TagCount{}
	for rows.Next() {
		var t notes.TagCount
		if err := rows.Scan(&t.Tag, &t.Count); err != nil {
			return nil, fmt.Errorf("scan tag count: %w", err)
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// NotesWithTag implements notes.Store.
func (d *DB) NotesWithTag(ctx context.Context, tag string) ([]notes.Row, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT `+noteCols+` FROM notes WHERE path IN (SELECT note FROM note_tags WHERE tag = ?)
		ORDER BY title COLLATE NOCASE, path`, strings.ToLower(tag))
	if err != nil {
		return nil, fmt.Errorf("notes with tag: %w", err)
	}
	rs, err := scanNoteRows(rows)
	rows.Close()
	if err != nil {
		return nil, err
	}
	return rs, d.attachTags(ctx, rs)
}

// OutputPathByName finds the newest library output with this file name
// (case-insensitive), for ![[bare name]] embeds; "" when there is none.
func (d *DB) OutputPathByName(ctx context.Context, name string) string {
	var p string
	err := d.ro.QueryRowContext(ctx, `SELECT path FROM outputs WHERE name = ? COLLATE NOCASE ORDER BY created_at DESC LIMIT 1`, name).Scan(&p)
	if err != nil {
		return ""
	}
	return p
}

// SearchNotes implements notes.Store. Title and file-name prefixes rank first.
func (d *DB) SearchNotes(ctx context.Context, q string, limit int) ([]notes.Row, error) {
	if limit <= 0 || limit > 200 {
		limit = 20
	}
	q = strings.TrimSpace(q)
	like := "%" + likeEscape(q) + "%"
	prefix := likeEscape(q) + "%"
	rows, err := d.ro.QueryContext(ctx, `SELECT `+noteCols+` FROM notes
		WHERE title LIKE ?1 ESCAPE '\' OR path LIKE ?1 ESCAPE '\'
		ORDER BY (title LIKE ?2 ESCAPE '\') DESC, length(title), title COLLATE NOCASE LIMIT ?3`, like, prefix, limit)
	if err != nil {
		return nil, fmt.Errorf("search notes: %w", err)
	}
	defer rows.Close()
	return scanNoteRows(rows) // no tags: this runs on every keystroke of [[ autocomplete
}
