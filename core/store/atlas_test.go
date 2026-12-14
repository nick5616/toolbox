package store

import (
	"context"
	"testing"

	"toolbox/core"
)

func TestAtlasQueries(t *testing.T) {
	db := openTemp(t)
	ctx := context.Background()
	putOut(t, db, "/lib/a.png", "", "bg-remover", 100, 1, core.KindImage)
	o2 := putOut(t, db, "/lib/b.png", "", "upscaler", 200, 1, core.KindImage)
	putOut(t, db, "/lib/c.mp3", "", "stems", 300, 1, core.KindAudio)
	if err := db.AddOutputInputs(ctx, o2.ID, []string{"/lib/a.png"}); err != nil {
		t.Fatal(err)
	}

	outs, err := db.AtlasOutputs(ctx, 2, 0, 0)
	if err != nil || len(outs) != 2 || outs[0].Path != "/lib/c.mp3" || outs[1].Path != "/lib/b.png" {
		t.Fatalf("outputs = %+v, %v", outs, err)
	}
	if outs, _ = db.AtlasOutputs(ctx, 10, 150, 250); len(outs) != 1 || outs[0].Path != "/lib/b.png" {
		t.Fatalf("range outputs = %+v", outs)
	}
	links, err := db.AtlasLineage(ctx, 10)
	if err != nil || len(links) != 1 || links[0].Input != "/lib/a.png" || links[0].Output != "/lib/b.png" {
		t.Fatalf("lineage = %+v, %v", links, err)
	}
	// Lineage is limited to the newest outputs: b is the 2nd newest.
	if links, _ = db.AtlasLineage(ctx, 1); len(links) != 0 {
		t.Fatalf("limited lineage = %+v", links)
	}
	stats, err := db.AtlasModuleStats(ctx)
	if err != nil || len(stats) != 3 {
		t.Fatalf("stats = %+v, %v", stats, err)
	}
}

func TestAtlasNotesAndRunning(t *testing.T) {
	db := openTemp(t)
	ctx := context.Background()
	for _, q := range []string{
		`INSERT INTO notes (path, title, mtime, size, daily) VALUES ('Ideas/synth.md', 'Synth', 50, 10, ''), ('Daily/2026-12-13.md', '2026-12-13', 60, 10, '2026-12-13')`,
		`INSERT INTO note_links (src, target, kind, heading) VALUES ('Daily/2026-12-13.md', 'Synth', 'link', ''), ('Ideas/synth.md', '/lib/a.png', 'embed', '')`,
		`INSERT INTO note_tags (note, tag) VALUES ('Ideas/synth.md', 'music')`,
	} {
		if _, err := db.sql.ExecContext(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	notes, err := db.AtlasNotes(ctx)
	if err != nil || len(notes) != 2 || notes[0].Path != "Daily/2026-12-13.md" {
		t.Fatalf("notes = %+v, %v", notes, err)
	}
	if l, err := db.AtlasNoteLinks(ctx); err != nil || len(l) != 2 {
		t.Fatalf("links = %+v, %v", l, err)
	}
	if tg, err := db.AtlasNoteTags(ctx); err != nil || len(tg) != 1 || tg[0].Tag != "music" {
		t.Fatalf("tags = %+v, %v", tg, err)
	}

	if err := db.InsertJob(ctx, core.Job{ID: "j1", ModuleID: "stems", Status: core.JobRunning, Inputs: []string{"/lib/a.png", "https://x"}, CreatedAt: 1, Attempt: 1}); err != nil {
		t.Fatal(err)
	}
	if err := db.InsertJob(ctx, core.Job{ID: "j2", ModuleID: "gif", Status: core.JobDone, Inputs: []string{"/lib/z.png"}, CreatedAt: 1, Attempt: 1}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.sql.ExecContext(ctx, `INSERT INTO pipeline_runs (id, pipeline_id, status, state, created_at) VALUES ('r1','p1','running','{}',1), ('r2','p2','done','{}',1)`); err != nil {
		t.Fatal(err)
	}
	run, err := db.AtlasRunning(ctx)
	if err != nil || len(run.Modules) != 1 || run.Modules[0] != "stems" || len(run.Inputs) != 1 || len(run.Pipelines) != 1 || run.Pipelines[0] != "p1" {
		t.Fatalf("running = %+v, %v", run, err)
	}
}

func TestAtlasRunOutputs(t *testing.T) {
	db := openTemp(t)
	ctx := context.Background()
	if err := db.InsertJob(ctx, core.Job{ID: "j1", ModuleID: "gif", Status: core.JobDone, Inputs: []string{}, CreatedAt: 1, Attempt: 1, PipelineRunID: "r1"}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.sql.ExecContext(ctx, `INSERT INTO pipeline_runs (id, pipeline_id, status, state, created_at) VALUES ('r1','p1','done','{}',1)`); err != nil {
		t.Fatal(err)
	}
	putOut(t, db, "/lib/x.gif", "j1", "gif", 10, 1, core.KindImage)
	got, err := db.AtlasRunOutputs(ctx, 10)
	if err != nil || len(got) != 1 || got[0].PipelineID != "p1" || got[0].Path != "/lib/x.gif" {
		t.Fatalf("run outputs = %+v, %v", got, err)
	}
}
