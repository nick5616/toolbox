package later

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
	now *time.Time
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	now := time.Date(2026, 12, 13, 14, 0, 0, 0, time.UTC)
	f := &fixture{now: &now}
	f.m = New(Deps{Store: db.LaterStore(), Now: func() time.Time { return *f.now }})
	return f
}

func tmpFile(t *testing.T, name string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestKinds(t *testing.T) {
	for path, want := range map[string]string{"a.PDF": KindPDF, "a.mp4": KindVideo, "a.mp3": KindVideo, "a.md": KindNote, "a.zip": KindFile} {
		if got := KindOfPath(path); got != want {
			t.Errorf("KindOfPath(%s) = %s, want %s", path, got, want)
		}
	}
	for u, want := range map[string]string{
		"https://www.youtube.com/watch?v=1": KindVideo, "https://youtu.be/x": KindVideo, "https://m.vimeo.com/1": KindVideo,
		"https://example.com/a.pdf": KindPDF, "https://example.com/post": KindLink, "https://notyoutube.com/": KindLink,
	} {
		if got := KindOfURL(u); got != want {
			t.Errorf("KindOfURL(%s) = %s, want %s", u, got, want)
		}
	}
}

func TestAddValidatesAndDedupes(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	pdf := tmpFile(t, "guide.pdf")
	res, err := f.m.Add(ctx, []NewItem{
		{URL: "https://example.com/a"}, {Path: pdf, Note: "chapter 3"}, {Title: "Try the tape trick"},
		{URL: "https://example.com/a"}, // again: not added twice
	})
	if err != nil || res.Added != 3 || len(res.Items) != 4 {
		t.Fatalf("add = %+v %v", res, err)
	}
	if res.Items[0].Title != "example.com/a" || res.Items[1].Kind != KindPDF || res.Items[1].Title != "guide" || res.Items[2].Kind != KindNote {
		t.Errorf("items = %+v", res.Items)
	}
	if res.Items[3].ID != res.Items[0].ID {
		t.Error("the duplicate wasn't recognised")
	}
	for name, n := range map[string]NewItem{
		"not http":   {URL: "javascript:alert(1)"},
		"ftp":        {URL: "ftp://x.example/a"},
		"relative":   {Path: "a.pdf"},
		"missing":    {Path: filepath.Join(t.TempDir(), "gone.pdf")},
		"directory":  {Path: t.TempDir()},
		"empty":      {},
		"bad kind":   {URL: "https://x.example", Kind: "bogus"},
		"only space": {Title: "   "},
	} {
		if _, err := f.m.Add(ctx, []NewItem{n}); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	// A done item may be queued again.
	_, _ = f.m.SetState(ctx, []string{res.Items[0].ID}, StateDone)
	again, _ := f.m.Add(ctx, []NewItem{{URL: "https://example.com/a"}})
	if again.Added != 1 {
		t.Errorf("a finished link should queue again: %+v", again)
	}
}

func TestStateSnoozeAndMassOps(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	res, _ := f.m.Add(ctx, []NewItem{{URL: "https://a.example"}, {URL: "https://b.example"}, {URL: "https://c.example"}})
	ids := []string{res.Items[0].ID, res.Items[1].ID, "ghost"}
	got, err := f.m.SetState(ctx, ids, StateDoing)
	if err != nil || len(got) != 2 {
		t.Fatalf("mass set = %+v %v", got, err)
	}
	if _, err := f.m.SetState(ctx, ids, "paused"); err == nil {
		t.Error("bad state accepted")
	}
	until := f.now.Add(48 * time.Hour).UnixMilli()
	_, _ = f.m.Snooze(ctx, []string{res.Items[0].ID}, until)
	cur, _ := f.m.Continue(ctx)
	if cur == nil || cur.ID != res.Items[1].ID {
		t.Errorf("continue should skip the snoozed item: %+v", cur)
	}
	if w, _ := f.m.Wake(ctx); len(w) != 0 {
		t.Errorf("woke early: %+v", w)
	}
	*f.now = f.now.Add(49 * time.Hour)
	w, _ := f.m.Wake(ctx)
	if len(w) != 1 || w[0].SnoozeUntil != 0 || w[0].ID != res.Items[0].ID {
		t.Errorf("wake = %+v", w)
	}
	_, _ = f.m.Snooze(ctx, []string{res.Items[0].ID}, until+1_000_000_000)
	_, _ = f.m.SetState(ctx, []string{res.Items[0].ID}, StateDone)
	all, _ := f.m.Items(ctx)
	for _, it := range all {
		if it.ID == res.Items[0].ID && (it.SnoozeUntil != 0 || it.State != StateDone) {
			t.Errorf("done should end the snooze: %+v", it)
		}
	}
	n, err := f.m.ClearDone(ctx)
	if err != nil || n != 1 {
		t.Errorf("clear done = %d %v", n, err)
	}
	if err := f.m.Remove(ctx, []string{res.Items[1].ID}); err != nil {
		t.Fatal(err)
	}
	if all, _ = f.m.Items(ctx); len(all) != 1 {
		t.Errorf("left = %+v", all)
	}
}

func TestPositionNoteAndTitle(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	res, _ := f.m.Add(ctx, []NewItem{{Path: tmpFile(t, "talk.mp4")}})
	id := res.Items[0].ID
	it, _ := f.m.SetPosition(ctx, id, 90_000)
	if it.PositionMs != 90_000 || it.State != StateDoing {
		t.Errorf("position = %+v", it)
	}
	it, _ = f.m.SetPosition(ctx, id, -5)
	if it.PositionMs != 0 || it.State != StateDoing {
		t.Errorf("negative = %+v", it)
	}
	it, _ = f.m.SetNote(ctx, id, strings.Repeat("x", MaxNoteLen+50))
	if len([]rune(it.Note)) != MaxNoteLen {
		t.Errorf("note length = %d", len(it.Note))
	}
	if _, err := f.m.SetTitle(ctx, id, " "); err == nil {
		t.Error("blank title accepted")
	}
	it, _ = f.m.SetTitle(ctx, id, "Great talk")
	if it.Title != "Great talk" {
		t.Error("title")
	}
	if _, err := f.m.SetNote(ctx, "ghost", "x"); !core.IsCode(err, core.CodeNotFound) {
		t.Errorf("missing item: %v", err)
	}
}

func TestAddStep(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	pdf := tmpFile(t, "guide.pdf")
	files := []core.RunFile{{Path: pdf, Name: "guide.pdf"}}
	raw := json.RawMessage(`{"note":"from {topic}","snoozeHours":2}`)
	jobs, err := f.m.PrepareStep(ctx, core.StepRequest{Options: raw, Item: core.StepItem{Files: files, Vars: map[string]string{"topic": "synths"}}})
	if err != nil || len(jobs) != 1 || len(jobs[0].Inputs) != 1 {
		t.Fatalf("prepare = %+v %v", jobs, err)
	}
	opts, _ := json.Marshal(jobs[0].Options)
	am := &AddModule{m: f.m}
	if err := am.Validate(jobs[0].Inputs, opts); err != nil {
		t.Fatal(err)
	}
	var result json.RawMessage
	job := core.NewJobContext(core.JobContext{ID: "j", ModuleID: AddModuleID, Inputs: jobs[0].Inputs, Options: opts,
		OutputDir: t.TempDir(), TempDir: t.TempDir()}, core.JobHooks{Result: func(b json.RawMessage) { result = b }})
	if err := am.Run(ctx, job); err != nil {
		t.Fatal(err)
	}
	items, _ := f.m.Items(ctx)
	if len(items) != 1 || items[0].Note != "from synths" || items[0].SnoozeUntil != f.now.Add(2*time.Hour).UnixMilli() {
		t.Fatalf("items = %+v", items)
	}
	out, err := f.m.StepOutputs(core.Job{ResultJSON: string(result)})
	if err != nil || len(out.Files) != 1 || out.Files[0].Path != pdf {
		t.Errorf("outputs = %+v %v", out, err)
	}

	// A link instead of files.
	jobs, err = f.m.PrepareStep(ctx, core.StepRequest{Options: json.RawMessage(`{"url":"https://example.com/{topic}"}`),
		Item: core.StepItem{Vars: map[string]string{"topic": "x"}}})
	if err != nil || jobs[0].Options.(AddOptions).Items[0].URL != "https://example.com/x" {
		t.Fatalf("link step = %+v %v", jobs, err)
	}
	if _, err := f.m.PrepareStep(ctx, core.StepRequest{Options: json.RawMessage(`{}`)}); err == nil {
		t.Error("an empty step was accepted")
	}
	if _, err := f.m.DescribeStep(json.RawMessage(`{"snoozeHours":-1}`)); err == nil {
		t.Error("negative snooze accepted")
	}
}

func TestIsAPipelineStep(t *testing.T) {
	f := newFixture(t)
	reg := core.NewRegistry()
	if err := Register(reg, f.m); err != nil {
		t.Fatal(err)
	}
	runner := pipeline.New(pipeline.Config{Reg: reg})
	found := false
	for _, st := range runner.Catalog() {
		if st.ID != ModuleID {
			continue
		}
		found = true
		if !st.Auto || st.ModuleID != AddModuleID {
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
	if !found {
		t.Fatal("Later isn't in the step catalogue")
	}
}

func TestFollowWithoutJobs(t *testing.T) {
	f := newFixture(t)
	res, _ := f.m.Add(context.Background(), []NewItem{{URL: "https://a.example"}})
	if err := f.m.Follow(res.Items[0].ID, "job"); err == nil {
		t.Error("Follow without a job manager should fail")
	}
}

func TestAttachSetsSavedCopy(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	res, _ := f.m.Add(ctx, []NewItem{{URL: "https://example.com/post"}})
	f.m.attach(res.Items[0].ID, core.Job{Outputs: []core.Output{{Path: `C:\a\Archive\post.html`}}})
	it, _ := f.m.d.Store.Get(ctx, res.Items[0].ID)
	if it.Path != `C:\a\Archive\post.html` || it.Kind != KindLink {
		t.Errorf("archive = %+v", it)
	}
	f.m.attach(res.Items[0].ID, core.Job{Outputs: []core.Output{{Path: `C:\a\clip.mp4`}}})
	it, _ = f.m.d.Store.Get(ctx, res.Items[0].ID)
	if it.Kind != KindVideo {
		t.Errorf("a download should make it a video: %+v", it)
	}
}
