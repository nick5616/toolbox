package store

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// Atlas graph queries (Phase 28 Part B §B2.6). Plain rows, no assembly: the
// graph is built in modules/atlas. Reads go through the read-only pool and
// never stat files (the graph must stay cheap at 20 000 nodes).

// AtlasOutput is a Library file as a graph node.
type AtlasOutput struct {
	Path      string
	Name      string
	ModuleID  string
	Kind      string
	CreatedAt int64
}

// AtlasLink says "Output was made from Input" (output_inputs).
type AtlasLink struct {
	Input  string
	Output string
}

// AtlasNote is a row of the notes table.
type AtlasNote struct {
	Path  string
	Title string
	MTime int64
	Daily string
}

// AtlasNoteLink is a row of note_links.
type AtlasNoteLink struct {
	Src     string
	Target  string
	Kind    string // link | embed
	Heading string
}

// AtlasNoteTag is a row of note_tags.
type AtlasNoteTag struct {
	Note string
	Tag  string
}

// AtlasModuleStat is how much a tool has made and when it last did.
type AtlasModuleStat struct {
	ModuleID string
	Last     int64
	Count    int
}

// AtlasRunOutput says "a run of this pipeline made this file".
type AtlasRunOutput struct {
	PipelineID string
	Path       string
}

// AtlasRunning is the work in progress right now.
type AtlasRunning struct {
	Modules   []string // modules with a queued or running job
	Inputs    []string // input paths of those jobs
	Pipelines []string // pipelines with a running run
}

// AtlasOutputs lists Library files newest first, optionally only those
// created in [since, until) (0 = unbounded).
func (d *DB) AtlasOutputs(ctx context.Context, limit int, since, until int64) ([]AtlasOutput, error) {
	q := `SELECT path, name, module_id, kind, created_at FROM outputs WHERE 1=1`
	var args []any
	if since > 0 {
		q += ` AND created_at >= ?`
		args = append(args, since)
	}
	if until > 0 {
		q += ` AND created_at < ?`
		args = append(args, until)
	}
	q += ` ORDER BY created_at DESC, id DESC LIMIT ?`
	args = append(args, max(limit, 0))
	rows, err := d.ro.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("atlas outputs: %w", err)
	}
	defer rows.Close()
	out := []AtlasOutput{}
	for rows.Next() {
		var o AtlasOutput
		if err := rows.Scan(&o.Path, &o.Name, &o.ModuleID, &o.Kind, &o.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan atlas output: %w", err)
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// AtlasLineage lists lineage rows for the newest `limit` outputs (the ones
// AtlasOutputs(limit, 0, 0) returns).
func (d *DB) AtlasLineage(ctx context.Context, limit int) ([]AtlasLink, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT i.input_path, o.path FROM output_inputs i
		JOIN (SELECT id, path FROM outputs ORDER BY created_at DESC, id DESC LIMIT ?) o ON o.id = i.output_id`, max(limit, 0))
	if err != nil {
		return nil, fmt.Errorf("atlas lineage: %w", err)
	}
	defer rows.Close()
	out := []AtlasLink{}
	for rows.Next() {
		var l AtlasLink
		if err := rows.Scan(&l.Input, &l.Output); err != nil {
			return nil, fmt.Errorf("scan atlas lineage: %w", err)
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// AtlasModuleStats lists every module that has made outputs.
func (d *DB) AtlasModuleStats(ctx context.Context) ([]AtlasModuleStat, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT module_id, MAX(created_at), COUNT(*) FROM outputs GROUP BY module_id`)
	if err != nil {
		return nil, fmt.Errorf("atlas module stats: %w", err)
	}
	defer rows.Close()
	out := []AtlasModuleStat{}
	for rows.Next() {
		var s AtlasModuleStat
		if err := rows.Scan(&s.ModuleID, &s.Last, &s.Count); err != nil {
			return nil, fmt.Errorf("scan atlas module stat: %w", err)
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// AtlasRunOutputs lists files made by pipeline runs (jobs tagged with a run),
// newest first.
func (d *DB) AtlasRunOutputs(ctx context.Context, limit int) ([]AtlasRunOutput, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT DISTINCT r.pipeline_id, o.path FROM outputs o
		JOIN jobs j ON j.id = o.job_id
		JOIN pipeline_runs r ON r.id = j.pipeline_run_id
		WHERE j.pipeline_run_id <> ''
		ORDER BY o.created_at DESC LIMIT ?`, max(limit, 0))
	if err != nil {
		return nil, fmt.Errorf("atlas run outputs: %w", err)
	}
	defer rows.Close()
	out := []AtlasRunOutput{}
	for rows.Next() {
		var r AtlasRunOutput
		if err := rows.Scan(&r.PipelineID, &r.Path); err != nil {
			return nil, fmt.Errorf("scan atlas run output: %w", err)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// AtlasNotes lists the Notebook index.
func (d *DB) AtlasNotes(ctx context.Context) ([]AtlasNote, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT path, title, mtime, daily FROM notes ORDER BY mtime DESC, path`)
	if err != nil {
		return nil, fmt.Errorf("atlas notes: %w", err)
	}
	defer rows.Close()
	out := []AtlasNote{}
	for rows.Next() {
		var n AtlasNote
		if err := rows.Scan(&n.Path, &n.Title, &n.MTime, &n.Daily); err != nil {
			return nil, fmt.Errorf("scan atlas note: %w", err)
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// AtlasNoteLinks lists every note link and embed.
func (d *DB) AtlasNoteLinks(ctx context.Context) ([]AtlasNoteLink, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT src, target, kind, heading FROM note_links`)
	if err != nil {
		return nil, fmt.Errorf("atlas note links: %w", err)
	}
	defer rows.Close()
	out := []AtlasNoteLink{}
	for rows.Next() {
		var l AtlasNoteLink
		if err := rows.Scan(&l.Src, &l.Target, &l.Kind, &l.Heading); err != nil {
			return nil, fmt.Errorf("scan atlas note link: %w", err)
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// AtlasNoteTags lists every note tag.
func (d *DB) AtlasNoteTags(ctx context.Context) ([]AtlasNoteTag, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT note, tag FROM note_tags`)
	if err != nil {
		return nil, fmt.Errorf("atlas note tags: %w", err)
	}
	defer rows.Close()
	out := []AtlasNoteTag{}
	for rows.Next() {
		var t AtlasNoteTag
		if err := rows.Scan(&t.Note, &t.Tag); err != nil {
			return nil, fmt.Errorf("scan atlas note tag: %w", err)
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// AtlasRunning reads what is queued or running right now.
func (d *DB) AtlasRunning(ctx context.Context) (AtlasRunning, error) {
	res := AtlasRunning{Modules: []string{}, Inputs: []string{}, Pipelines: []string{}}
	rows, err := d.ro.QueryContext(ctx, `SELECT module_id, inputs FROM jobs WHERE status IN ('queued','running')`)
	if err != nil {
		return res, fmt.Errorf("atlas running jobs: %w", err)
	}
	seenMod, seenIn := map[string]bool{}, map[string]bool{}
	for rows.Next() {
		var mod, inputs string
		if err := rows.Scan(&mod, &inputs); err != nil {
			rows.Close()
			return res, fmt.Errorf("scan atlas running job: %w", err)
		}
		if !seenMod[mod] {
			seenMod[mod] = true
			res.Modules = append(res.Modules, mod)
		}
		var in []string
		if json.Unmarshal([]byte(inputs), &in) == nil {
			for _, p := range in {
				if p != "" && !strings.HasPrefix(p, "http") && !seenIn[p] {
					seenIn[p] = true
					res.Inputs = append(res.Inputs, p)
				}
			}
		}
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return res, err
	}
	prows, err := d.ro.QueryContext(ctx, `SELECT DISTINCT pipeline_id FROM pipeline_runs WHERE status = 'running'`)
	if err != nil {
		return res, fmt.Errorf("atlas running pipelines: %w", err)
	}
	defer prows.Close()
	for prows.Next() {
		var id string
		if err := prows.Scan(&id); err != nil {
			return res, fmt.Errorf("scan atlas running pipeline: %w", err)
		}
		res.Pipelines = append(res.Pipelines, id)
	}
	return res, prows.Err()
}

// RecallInboxItem is an Inbox item as Recall reads it (inbox_items).
type RecallInboxItem struct {
	ID        string
	Kind      string
	Text      string
	Path      string
	URL       string
	Project   string
	CreatedAt int64
}

// RecallInbox lists Inbox items that carry text or a link (newest first, at
// most limit). Done and routed items count: they are still things you wrote.
func (d *DB) RecallInbox(ctx context.Context, limit int) ([]RecallInboxItem, error) {
	rows, err := d.ro.QueryContext(ctx, `SELECT id, kind, text, path, url, project, created_at FROM inbox_items
		WHERE text <> '' OR url <> '' ORDER BY created_at DESC LIMIT ?`, max(limit, 0))
	if err != nil {
		return nil, fmt.Errorf("recall inbox: %w", err)
	}
	defer rows.Close()
	out := []RecallInboxItem{}
	for rows.Next() {
		var it RecallInboxItem
		if err := rows.Scan(&it.ID, &it.Kind, &it.Text, &it.Path, &it.URL, &it.Project, &it.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan recall inbox item: %w", err)
		}
		out = append(out, it)
	}
	return out, rows.Err()
}
