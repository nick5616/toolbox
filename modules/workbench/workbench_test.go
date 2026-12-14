package workbench

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/pipeline"
	"toolbox/core/store"
)

type fixture struct {
	m   *Module
	lib string
	now *time.Time
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	lib := t.TempDir()
	now := time.Date(2026, 12, 13, 14, 5, 0, 0, time.Local)
	f := &fixture{lib: lib, now: &now}
	f.m = New(Deps{
		Store: db, ProjectsDir: t.TempDir(), Library: func() string { return lib },
		Now: func() time.Time { return *f.now },
	})
	return f
}

func writeFile(t *testing.T, dir, name, body string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCreateWritesNoteAndUniqueNames(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	a, err := f.m.Create(ctx, "Synth: build?", "Make a synth")
	if err != nil {
		t.Fatal(err)
	}
	if a.Doc.NoteFile != "Projects/Synth build.md" {
		t.Fatalf("note file = %q", a.Doc.NoteFile)
	}
	b, err := f.m.Create(ctx, "Synth build", "")
	if err != nil {
		t.Fatal(err)
	}
	if b.Doc.NoteFile != "Projects/Synth build 2.md" {
		t.Fatalf("second note = %q", b.Doc.NoteFile)
	}
	body, err := os.ReadFile(a.NotePath)
	if err != nil || !strings.HasPrefix(string(body), "# Synth: build?\n\nMake a synth") {
		t.Fatalf("note = %q %v", body, err)
	}
	if !strings.HasPrefix(a.NotePath, filepath.Join(f.lib, "Notes")) {
		t.Errorf("note outside Notes: %s", a.NotePath)
	}
}

func TestLogAppendsSectionsAtomically(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "Bench", "")
	file := writeFile(t, t.TempDir(), "plan.pdf", "x")
	p, err := f.m.AddLog(ctx, p.ID, "Cut the legs.\n# not a heading\nDone.", []string{file})
	if err != nil {
		t.Fatal(err)
	}
	*f.now = f.now.Add(26 * time.Hour)
	if _, err = f.m.AddLog(ctx, p.ID, "Sanded.", nil); err != nil {
		t.Fatal(err)
	}
	entries, err := f.m.Log(ctx, p.ID)
	if err != nil || len(entries) != 2 {
		t.Fatalf("entries = %+v %v", entries, err)
	}
	if entries[0].Heading != "2026-12-14 16:05" || entries[0].Body != "Sanded." {
		t.Errorf("newest = %+v", entries[0])
	}
	if !strings.Contains(entries[1].Body, `\# not a heading`) || !strings.Contains(entries[1].Body, "plan.pdf") {
		t.Errorf("older = %+v", entries[1])
	}
	if entries[1].At == 0 {
		t.Error("date not parsed")
	}
	// No temp files are left next to the note.
	des, _ := os.ReadDir(filepath.Dir(p.NotePath))
	for _, e := range des {
		if strings.HasSuffix(e.Name(), ".tmp") {
			t.Errorf("leftover %s", e.Name())
		}
	}
	got, _ := f.m.Get(ctx, p.ID)
	if got.Doc.LastLogAt != f.now.UnixMilli() {
		t.Errorf("lastLogAt = %d", got.Doc.LastLogAt)
	}
	if _, err := f.m.AddLog(ctx, p.ID, "  ", nil); err == nil {
		t.Error("an empty entry was accepted")
	}
}

func TestLogRecreatesDeletedNote(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "Bench", "")
	_ = os.Remove(p.NotePath)
	if _, err := f.m.AddLog(ctx, p.ID, "Back again", nil); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(p.NotePath)
	if !strings.HasPrefix(string(b), "# Bench\n\n## ") {
		t.Errorf("note = %q", b)
	}
}

func TestNotePathStaysInsideNotes(t *testing.T) {
	f := newFixture(t)
	if _, err := f.m.notePath("../escape.md"); err == nil {
		t.Error("escaped the Notes folder")
	}
	if _, err := f.m.notePath("Projects/ok.md"); err != nil {
		t.Error(err)
	}
}

func TestActions(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "P", "")
	for _, s := range []string{"one", "two", "three"} {
		var err error
		if p, err = f.m.AddAction(ctx, p.ID, s); err != nil {
			t.Fatal(err)
		}
	}
	ids := []string{p.Doc.Actions[0].ID, p.Doc.Actions[2].ID}
	p, _ = f.m.SetActionsDone(ctx, p.ID, ids, true)
	if p.Doc.OpenActions() != 1 || p.Doc.Actions[0].DoneAt == 0 {
		t.Fatalf("after mass check: %+v", p.Doc.Actions)
	}
	p, _ = f.m.MoveAction(ctx, p.ID, p.Doc.Actions[2].ID, p.Doc.Actions[0].ID)
	if p.Doc.Actions[0].Text != "three" {
		t.Errorf("order = %+v", p.Doc.Actions)
	}
	p, _ = f.m.ClearDone(ctx, p.ID)
	if len(p.Doc.Actions) != 1 || p.Doc.Actions[0].Text != "two" {
		t.Errorf("after clear = %+v", p.Doc.Actions)
	}
	if _, err := f.m.AddAction(ctx, p.ID, "   "); err == nil {
		t.Error("blank action accepted")
	}
	next, _ := f.m.NextActions(ctx, 5)
	if len(next) != 1 || next[0].Text != "two" {
		t.Errorf("next = %+v", next)
	}
	_, _ = f.m.SetStatus(ctx, p.ID, StatusPaused)
	if next, _ = f.m.NextActions(ctx, 5); len(next) != 0 {
		t.Errorf("a paused project offered %+v", next)
	}
	if _, err := f.m.SetStatus(ctx, p.ID, "nope"); err == nil {
		t.Error("bad status accepted")
	}
}

func TestSessionsAccrueTime(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "P", "")
	p, _ = f.m.StartTimer(ctx, p.ID)
	*f.now = f.now.Add(30 * time.Minute)
	got, _ := f.m.Get(ctx, p.ID)
	if got.TotalMs != 30*60_000 {
		t.Errorf("running timer = %d", got.TotalMs)
	}
	p, _ = f.m.StopTimer(ctx, p.ID, "legs")
	if p.Doc.TimerStartedAt != 0 || len(p.Doc.Sessions) != 1 || p.TotalMs != 30*60_000 {
		t.Fatalf("after stop = %+v", p.Doc)
	}
	p, _ = f.m.AddSession(ctx, p.ID, 15, "")
	if p.TotalMs != 45*60_000 {
		t.Errorf("manual = %d", p.TotalMs)
	}
	// A Focus session accrues up to now, and ending it early clamps it.
	start := f.now.UnixMilli()
	p, err := f.m.RecordFocus(ctx, p.ID, "focus-1", start, start+50*60_000)
	if err != nil {
		t.Fatal(err)
	}
	*f.now = f.now.Add(10 * time.Minute)
	got, _ = f.m.Get(ctx, p.ID)
	if got.TotalMs != 55*60_000 {
		t.Errorf("focus accruing = %d", got.TotalMs)
	}
	sid := p.Doc.Sessions[len(p.Doc.Sessions)-1].ID
	p, _ = f.m.EndSession(ctx, p.ID, sid)
	*f.now = f.now.Add(time.Hour)
	got, _ = f.m.Get(ctx, p.ID)
	if got.TotalMs != 55*60_000 {
		t.Errorf("after ending early = %d", got.TotalMs)
	}
	if _, err := f.m.RecordFocus(ctx, p.ID, "x", 10, 5); err == nil {
		t.Error("a session ending before it starts was accepted")
	}
	if _, err := f.m.AddSession(ctx, p.ID, 0, ""); err == nil {
		t.Error("0 minutes accepted")
	}
}

func TestMetrics(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "P", "")
	p, err := f.m.AddMetric(ctx, p.ID, "BPM", "bpm")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.m.AddMetric(ctx, p.ID, "bpm", ""); err == nil {
		t.Error("duplicate metric accepted")
	}
	mid := p.Doc.Metrics[0].ID
	p, _ = f.m.AddPoint(ctx, p.ID, mid, 90, 2000)
	p, _ = f.m.AddPoint(ctx, p.ID, mid, 80, 1000)
	pts := p.Doc.Metrics[0].Points
	if len(pts) != 2 || pts[0].Value != 80 {
		t.Fatalf("points not sorted by time: %+v", pts)
	}
	p, _ = f.m.AddPoint(ctx, p.ID, mid, 95, 0)
	if p.Doc.Metrics[0].Points[2].At != f.now.UnixMilli() {
		t.Error("at 0 should be now")
	}
	p, _ = f.m.RemovePoint(ctx, p.ID, mid, 1000)
	if len(p.Doc.Metrics[0].Points) != 2 {
		t.Error("point not removed")
	}
	nan := 0.0
	if _, err := f.m.AddPoint(ctx, p.ID, mid, nan/nan, 0); err == nil {
		t.Error("NaN accepted")
	}
	p, _ = f.m.RemoveMetric(ctx, p.ID, mid)
	if len(p.Doc.Metrics) != 0 {
		t.Error("metric not removed")
	}
}

func TestFilesAndWall(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "P", "")
	dir := t.TempDir()
	pdf := writeFile(t, dir, "plan.pdf", "x")
	jpg := writeFile(t, dir, "a.jpg", "x")
	png := writeFile(t, dir, "b.png", "x")
	old := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	_ = os.Chtimes(png, old, old)
	p, _ = f.m.AddFiles(ctx, p.ID, []string{pdf, pdf, "relative.txt", dir, filepath.Join(dir, "nope.txt")})
	if len(p.Doc.Files) != 1 || p.Doc.Files[0].Name != "plan.pdf" {
		t.Fatalf("files = %+v", p.Doc.Files)
	}
	p, _ = f.m.AddPictures(ctx, p.ID, []string{jpg, png, pdf})
	if len(p.Doc.Wall) != 2 || p.Doc.Wall[0].Path != png {
		t.Fatalf("wall (oldest first, pictures only) = %+v", p.Doc.Wall)
	}
	_ = os.Remove(pdf)
	got, _ := f.m.Get(ctx, p.ID)
	if len(got.Missing) != 1 || got.Missing[0] != pdf {
		t.Errorf("missing = %v", got.Missing)
	}
	cards, _ := f.m.List(ctx)
	if len(cards) != 1 || cards[0].Cover != jpg {
		t.Errorf("cover = %+v", cards)
	}
	p, _ = f.m.RemoveFiles(ctx, p.ID, []string{pdf})
	p, _ = f.m.RemovePictures(ctx, p.ID, []string{p.Doc.Wall[0].ID})
	if len(p.Doc.Files) != 0 || len(p.Doc.Wall) != 1 {
		t.Errorf("after removing: %+v %+v", p.Doc.Files, p.Doc.Wall)
	}
}

func TestStalled(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "P", "")
	if p.Stalled {
		t.Error("a new project is stalled")
	}
	*f.now = f.now.Add(15 * 24 * time.Hour)
	got, _ := f.m.Get(ctx, p.ID)
	if !got.Stalled {
		t.Error("a 15-day-old project with no log should be stalled")
	}
	got, _ = f.m.AddLog(ctx, p.ID, "Back", nil)
	if got.Stalled {
		t.Error("a log entry should end the stall")
	}
	*f.now = f.now.Add(15 * 24 * time.Hour)
	got, _ = f.m.SetStatus(ctx, p.ID, StatusPaused)
	if got.Stalled {
		t.Error("only active projects stall")
	}
}

func TestDeleteKeepsNote(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "P", "")
	if err := f.m.Delete(ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(p.NotePath); err != nil {
		t.Errorf("the note was removed: %v", err)
	}
	if _, err := f.m.Get(ctx, p.ID); err == nil {
		t.Error("project still there")
	}
}

// ---- the step ----

func stepJob(t *testing.T, m *Module, opts StepOptions, files []core.RunFile) []core.StepJob {
	t.Helper()
	raw, _ := json.Marshal(opts)
	jobs, err := m.PrepareStep(context.Background(), core.StepRequest{
		Options: raw, Item: core.StepItem{Files: files, Vars: map[string]string{"topic": "bench"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return jobs
}

func runLog(t *testing.T, m *Module, j core.StepJob) core.StepResult {
	t.Helper()
	raw, _ := json.Marshal(j.Options)
	lm := &LogModule{m: m}
	if err := lm.Validate(j.Inputs, raw); err != nil {
		t.Fatal(err)
	}
	var result json.RawMessage
	job := core.NewJobContext(core.JobContext{ID: "j", ModuleID: LogModuleID, Inputs: j.Inputs, Options: raw,
		OutputDir: t.TempDir(), TempDir: t.TempDir()}, core.JobHooks{Result: func(b json.RawMessage) { result = b }})
	if err := lm.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	res, err := m.StepOutputs(core.Job{ResultJSON: string(result)})
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func TestLogStep(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "Bench", "")
	pic := writeFile(t, t.TempDir(), "shot.jpg", "x")
	files := []core.RunFile{{Path: pic, Name: "shot.jpg", Kind: core.KindImage}}

	jobs := stepJob(t, f.m, StepOptions{Project: p.ID, Note: "Finished {topic}", Attach: AttachWall}, files)
	if len(jobs) != 1 || len(jobs[0].Inputs) != 1 {
		t.Fatalf("jobs = %+v", jobs)
	}
	res := runLog(t, f.m, jobs[0])
	if len(res.Files) != 1 || res.Files[0].Path != pic {
		t.Errorf("the files weren't passed on: %+v", res.Files)
	}
	got, _ := f.m.Get(ctx, p.ID)
	if len(got.Doc.Wall) != 1 || len(got.Doc.Files) != 0 {
		t.Errorf("attach wall: wall=%d files=%d", len(got.Doc.Wall), len(got.Doc.Files))
	}
	log, _ := f.m.Log(ctx, p.ID)
	if len(log) != 1 || !strings.Contains(log[0].Body, "Finished bench") || !strings.Contains(log[0].Body, "shot.jpg") {
		t.Errorf("log = %+v", log)
	}

	runLog(t, f.m, stepJob(t, f.m, StepOptions{Project: p.ID, Note: "plain", Attach: AttachFiles}, files)[0])
	got, _ = f.m.Get(ctx, p.ID)
	if len(got.Doc.Files) != 1 {
		t.Errorf("attach files: %d", len(got.Doc.Files))
	}

	// No project, or nothing to log.
	if _, err := f.m.PrepareStep(ctx, core.StepRequest{Options: json.RawMessage(`{"note":"x"}`)}); err == nil {
		t.Error("no project accepted")
	}
	if _, err := f.m.PrepareStep(ctx, core.StepRequest{Options: json.RawMessage(`{"project":"` + p.ID + `"}`)}); err == nil {
		t.Error("an empty step was accepted")
	}
	if _, err := f.m.DescribeStep(json.RawMessage(`{"attach":"everything"}`)); err == nil {
		t.Error("bad attach accepted")
	}
	info, err := f.m.DescribeStep(json.RawMessage(`{"project":"` + p.ID + `"}`))
	if err != nil || !info.NoFiles || info.Summary != "Log to Bench" {
		t.Errorf("describe = %+v %v", info, err)
	}
}

func TestIsAPipelineStep(t *testing.T) {
	f := newFixture(t)
	reg := core.NewRegistry()
	if err := Register(reg, f.m); err != nil {
		t.Fatal(err)
	}
	runner := pipeline.New(pipeline.Config{Reg: reg})
	var found bool
	for _, st := range runner.Catalog() {
		if st.ID == ModuleID {
			found = true
			if !st.Auto || st.ModuleID != LogModuleID {
				t.Errorf("step type = %+v", st)
			}
			check := runner.Describe(core.Pipeline{Name: "p", Steps: []core.PipelineStep{{
				ID: "aaaaaaaa", Type: ModuleID, From: pipeline.FromInput, OptionsJSON: st.DefaultsJSON,
			}}})
			for _, p := range check.Steps[0].Problems {
				if strings.Contains(p, "isn't available") || strings.Contains(p, "can't run on its own") {
					t.Errorf("describe: %s", p)
				}
			}
		}
	}
	if !found {
		t.Fatal("Workbench isn't in the step catalogue")
	}
	d, _ := reg.Descriptor(ModuleID)
	if d.Category != core.CategoryMind || d.Hidden {
		t.Errorf("descriptor = %+v", d)
	}
}

// With an Append hook (the Notebook), entries go through it and Workbench
// doesn't write the note itself.
func TestLogUsesTheAppendHook(t *testing.T) {
	f := newFixture(t)
	var rels, entries []string
	f.m.d.Append = func(rel, md string) error { rels = append(rels, rel); entries = append(entries, md); return nil }
	ctx := context.Background()
	p, _ := f.m.Create(ctx, "Bench", "")
	if err := os.Remove(p.NotePath); err != nil {
		t.Fatal(err)
	}
	if _, err := f.m.AddLog(ctx, p.ID, "Cut the legs.", nil); err != nil {
		t.Fatal(err)
	}
	if len(rels) != 1 || rels[0] != p.Doc.NoteFile || !strings.HasPrefix(entries[0], "## 2026-12-13 14:05\n\nCut the legs.") {
		t.Fatalf("hook got %v %q", rels, entries)
	}
	if _, err := os.Stat(p.NotePath); err == nil {
		t.Error("the note was written around the hook")
	}
}
