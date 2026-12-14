package inbox

import (
	"context"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/pipeline"
	"toolbox/core/store"
)

type emitted struct {
	mu sync.Mutex
	n  []int
}

func (e *emitted) Emit(name string, data any) {
	if name != EventChanged {
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.n = append(e.n, data.(Changed).Open)
}

type rig struct {
	m    *Module
	db   *store.DB
	lib  string
	ev   *emitted
	obs  func(core.Job)
	clk  time.Time
	jobN int
}

func newRig(t *testing.T, mut func(*Deps)) *rig {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	r := &rig{db: db, lib: filepath.Join(t.TempDir(), "Library"), ev: &emitted{}, clk: time.Date(2026, 12, 13, 14, 5, 0, 0, time.Local)}
	d := Deps{
		Store: db, Library: func() string { return r.lib }, Emitter: r.ev,
		Observe: func(fn func(core.Job)) func() { r.obs = fn; return func() {} },
		Now:     func() time.Time { return r.clk },
		Async:   func(f func()) { f() },
	}
	if mut != nil {
		mut(&d)
	}
	r.m = New(d)
	return r
}

func (r *rig) read(t *testing.T, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(r.lib, filepath.FromSlash(rel)))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestCaptureTextLinkClipAndFiles(t *testing.T) {
	var archived, downloaded []string
	r := newRig(t, func(d *Deps) {
		d.Archive = func(u string) error { archived = append(archived, u); return nil }
		d.Download = func(u string) error { downloaded = append(downloaded, u); return errors.New("boom") }
	})
	ctx := context.Background()

	if _, err := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "   "}); core.AsAppError(err) == nil {
		t.Fatal("empty text must be refused")
	}
	res, err := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: " try a bigger cap ", Project: " Amp ", Source: "popup"})
	if err != nil || len(res.Items) != 1 {
		t.Fatalf("text: %+v %v", res, err)
	}
	if it := res.Items[0]; it.Kind != store.InboxText || it.Text != "try a bigger cap" || it.Project != "Amp" || it.Source != "popup" {
		t.Fatalf("text item = %+v", it)
	}

	// A text that is only a link is a link.
	res, err = r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "https://example.com/post", Action: LinkArchive})
	if err != nil || res.Items[0].Kind != store.InboxLink || res.Items[0].URL != "https://example.com/post" {
		t.Fatalf("link-as-text: %+v %v", res, err)
	}
	if len(archived) != 1 || res.Warning != "" {
		t.Fatalf("archive: %v warn=%q", archived, res.Warning)
	}

	res, err = r.m.Capture(ctx, CaptureRequest{Kind: CaptureLink, URL: "https://example.com/v", Action: LinkDownload})
	if err != nil || res.Items[0].Kind != store.InboxLink {
		t.Fatalf("link: %+v %v", res, err)
	}
	if len(downloaded) != 1 || !strings.Contains(res.Warning, "Saved the link") {
		t.Fatalf("a failed download keeps the item and warns: %q", res.Warning)
	}
	if _, err := r.m.Capture(ctx, CaptureRequest{Kind: CaptureLink, URL: "javascript:alert(1)"}); core.AsAppError(err) == nil {
		t.Fatal("a non-http link must be refused")
	}

	res, err = r.m.Capture(ctx, CaptureRequest{Kind: CaptureClip, Text: "copied words"})
	if err != nil || res.Items[0].Kind != store.InboxClip {
		t.Fatalf("clip: %+v %v", res, err)
	}

	src := filepath.Join(t.TempDir(), "photo.jpg")
	if err := os.WriteFile(src, []byte("jpeg"), 0o644); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	res, err = r.m.Capture(ctx, CaptureRequest{Kind: CaptureFiles, Files: []string{src, src, dir}})
	if err != nil || len(res.Items) != 2 {
		t.Fatalf("files: %+v %v", res, err)
	}
	if !strings.Contains(res.Warning, "folder") {
		t.Fatalf("a folder warns: %q", res.Warning)
	}
	want := filepath.Join(r.lib, "Inbox", "photo.jpg")
	if res.Items[0].Path != want || res.Items[1].Path != filepath.Join(r.lib, "Inbox", "photo (1).jpg") {
		t.Fatalf("copies = %q %q", res.Items[0].Path, res.Items[1].Path)
	}
	if b, _ := os.ReadFile(src); string(b) != "jpeg" {
		t.Fatal("the original was touched")
	}
	// A file already in the Inbox folder isn't copied again.
	res, err = r.m.Capture(ctx, CaptureRequest{Kind: CaptureFiles, Files: []string{want}})
	if err != nil || res.Items[0].Path != want {
		t.Fatalf("in place: %+v %v", res, err)
	}

	open, _ := r.m.List(ctx, true)
	if len(open) != 7 {
		t.Fatalf("open = %d", len(open))
	}
	if len(r.ev.n) == 0 || r.ev.n[len(r.ev.n)-1] != 7 {
		t.Fatalf("events = %v", r.ev.n)
	}
}

func TestRouteToDailyAndNewNote(t *testing.T) {
	r := newRig(t, nil)
	ctx := context.Background()
	r.clk = time.Date(2026, 12, 13, 9, 30, 0, 0, time.Local)
	a, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "line one\nline two", Project: "Amp build"})
	r.clk = r.clk.Add(time.Hour)
	b, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureLink, URL: "https://example.com/x", Text: "A good page"})
	r.clk = r.clk.Add(time.Hour)
	f := filepath.Join(t.TempDir(), "board.png")
	_ = os.WriteFile(f, []byte("png"), 0o644)
	c, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureFiles, Files: []string{f}})
	ids := []string{c.Items[0].ID, a.Items[0].ID, b.Items[0].ID}

	r.clk = time.Date(2026, 12, 14, 8, 0, 0, 0, time.Local)
	res, err := r.m.Route(ctx, ids, Destination{Kind: DestNote})
	if err != nil || res.Routed != 3 || res.Note != "Daily/2026-12-14.md" {
		t.Fatalf("route = %+v %v", res, err)
	}
	got := r.read(t, "Notes/Daily/2026-12-14.md")
	for _, want := range []string{
		"# 2026-12-14\n\n",
		"- 09:30 line one #amp-build\n  line two\n",
		"- 10:30 [A good page](https://example.com/x)\n",
		"- 11:30 ![[Inbox/board.png]]\n",
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("daily note misses %q:\n%s", want, got)
		}
	}
	if strings.Index(got, "09:30") > strings.Index(got, "11:30") {
		t.Fatal("items are written oldest first")
	}

	// Routing again does nothing: they are sorted.
	if res, _ := r.m.Route(ctx, ids, Destination{Kind: DestNote}); res.Routed != 0 {
		t.Fatalf("re-route = %+v", res)
	}

	// A second batch appends to the same daily note.
	r.clk = r.clk.Add(time.Hour)
	d, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "another"})
	if _, err := r.m.Route(ctx, []string{d.Items[0].ID}, Destination{Kind: DestNote}); err != nil {
		t.Fatal(err)
	}
	got = r.read(t, "Notes/Daily/2026-12-14.md")
	if !strings.Contains(got, "line one") || !strings.Contains(got, "- 09:00 another\n") {
		t.Fatalf("append lost something:\n%s", got)
	}
	if matches, _ := filepath.Glob(filepath.Join(r.lib, "Notes", "Daily", "*.tmp")); len(matches) != 0 {
		t.Fatalf("temp files left: %v", matches)
	}

	// New note: one thought becomes a note titled by it.
	e, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "Idea: <fuzz> pedal / octave up?"})
	res, err = r.m.Route(ctx, []string{e.Items[0].ID}, Destination{Kind: DestNote, NewNote: true})
	if err != nil || res.Note != "Idea fuzz pedal octave up.md" {
		t.Fatalf("new note = %+v %v", res, err)
	}
	if body := r.read(t, "Notes/"+res.Note); body != "# Idea: <fuzz> pedal / octave up?\n" {
		t.Fatalf("new note body = %q", body)
	}
	// Several items make one note named by the date.
	g1, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "x"})
	g2, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "y"})
	res, err = r.m.Route(ctx, []string{g1.Items[0].ID, g2.Items[0].ID}, Destination{Kind: DestNote, NewNote: true})
	if err != nil || res.Note != "Inbox 2026-12-14 0900.md" || res.Routed != 2 {
		t.Fatalf("multi = %+v %v", res, err)
	}
	// Same title again never overwrites.
	h1, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "x"})
	h2, _ := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "y"})
	res, _ = r.m.Route(ctx, []string{h1.Items[0].ID, h2.Items[0].ID}, Destination{Kind: DestNote, NewNote: true})
	if res.Note != "Inbox 2026-12-14 0900 (1).md" {
		t.Fatalf("second multi note = %q", res.Note)
	}

	// The item remembers where it went.
	it, _ := r.db.GetInboxItem(ctx, a.Items[0].ID)
	if it.DoneAt == 0 || it.RoutedTo != "note:Daily/2026-12-14.md" {
		t.Fatalf("item = %+v", it)
	}
}

func TestRouteProjectLaterBoardDiscard(t *testing.T) {
	var laterGot, boardGot []string
	r := newRig(t, func(d *Deps) {
		d.Later = func(_ context.Context, items []Item) error {
			for _, it := range items {
				laterGot = append(laterGot, it.Text)
			}
			return nil
		}
		d.Board = func(_ context.Context, board string, items []Item) (string, error) {
			if board == "" {
				board = "Inbox"
			}
			for _, it := range items {
				boardGot = append(boardGot, board+":"+it.Text)
			}
			return board, nil
		}
	})
	ctx := context.Background()
	mk := func(s string) string {
		res, err := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: s})
		if err != nil {
			t.Fatal(err)
		}
		return res.Items[0].ID
	}
	a, b, c, d := mk("a"), mk("b"), mk("c"), mk("d")

	if _, err := r.m.Route(ctx, []string{a}, Destination{Kind: DestProject, Project: "  "}); core.AsAppError(err) == nil {
		t.Fatal("a project needs a name")
	}
	if _, err := r.m.Route(ctx, []string{a}, Destination{Kind: "nope"}); core.AsAppError(err) == nil {
		t.Fatal("unknown destination")
	}
	if res, err := r.m.Route(ctx, []string{a}, Destination{Kind: DestProject, Project: "Synth"}); err != nil || res.Routed != 1 {
		t.Fatalf("project: %+v %v", res, err)
	}
	if it, _ := r.db.GetInboxItem(ctx, a); it.Project != "Synth" || it.RoutedTo != "project:Synth" {
		t.Fatalf("project item = %+v", it)
	}
	if _, err := r.m.Route(ctx, []string{b}, Destination{Kind: DestLater}); err != nil {
		t.Fatal(err)
	}
	if _, err := r.m.Route(ctx, []string{c}, Destination{Kind: DestBoard}); err != nil {
		t.Fatal(err)
	}
	if err := r.m.Discard(ctx, []string{d}); err != nil {
		t.Fatal(err)
	}
	if len(laterGot) != 1 || laterGot[0] != "b" || len(boardGot) != 1 || boardGot[0] != "Inbox:c" {
		t.Fatalf("hooks got later=%v board=%v", laterGot, boardGot)
	}
	if later, _ := r.db.InboxRoutedTo(ctx, "later", 0); len(later) != 1 || later[0].ID != b {
		t.Fatalf("later = %+v", later)
	}
	if board, _ := r.db.InboxRoutedTo(ctx, "board", 0); len(board) != 1 {
		t.Fatalf("board = %+v", board)
	}
	if open, _ := r.m.List(ctx, true); len(open) != 0 {
		t.Fatalf("open = %+v", open)
	}
	if all, _ := r.m.List(ctx, false); len(all) != 4 {
		t.Fatalf("all = %d", len(all))
	}
	if n := r.ev.n[len(r.ev.n)-1]; n != 0 {
		t.Fatalf("last open count = %d", n)
	}
	// Nothing went to Notes.
	if _, err := os.Stat(filepath.Join(r.lib, "Notes")); !os.IsNotExist(err) {
		t.Fatal("routing elsewhere wrote notes")
	}
}

func TestVoiceMemoTranscribed(t *testing.T) {
	var started []string
	r := newRig(t, func(d *Deps) {
		d.Transcribe = func(p string) (string, error) { started = append(started, p); return "job-1", nil }
	})
	ctx := context.Background()
	b64 := base64.StdEncoding.EncodeToString([]byte("OggS-fake"))

	if _, err := r.m.SaveVoiceMemo(ctx, b64, ".exe"); core.AsAppError(err) == nil {
		t.Fatal("unknown format")
	}
	if _, err := r.m.SaveVoiceMemo(ctx, "", ".webm"); core.AsAppError(err) == nil {
		t.Fatal("empty memo")
	}
	if _, err := r.m.SaveVoiceMemo(ctx, "!!!notbase64", ".webm"); core.AsAppError(err) == nil {
		t.Fatal("bad data")
	}
	it, err := r.m.SaveVoiceMemo(ctx, b64, "webm")
	if err != nil {
		t.Fatal(err)
	}
	if it.Kind != store.InboxVoice || filepath.Base(it.Path) != "Voice memo 2026-12-13 1405.webm" || it.Text != "" {
		t.Fatalf("memo = %+v", it)
	}
	if b, _ := os.ReadFile(it.Path); string(b) != "OggS-fake" {
		t.Fatal("memo bytes")
	}
	if len(started) != 1 || started[0] != it.Path {
		t.Fatalf("transcription = %v", started)
	}

	// The job finishing carries its text to the item; other jobs are ignored.
	txt := filepath.Join(t.TempDir(), "memo.txt")
	_ = os.WriteFile(txt, []byte("  buy flux and solder \n"), 0o644)
	r.obs(core.Job{ID: "other", Status: core.JobDone, Outputs: []core.Output{{Path: txt}}})
	if got, _ := r.db.GetInboxItem(ctx, it.ID); got.Text != "" {
		t.Fatal("an unrelated job changed the item")
	}
	r.obs(core.Job{ID: "job-1", Status: core.JobRunning})
	r.obs(core.Job{ID: "job-1", Status: core.JobDone, Outputs: []core.Output{{Path: txt}}})
	if got, _ := r.db.GetInboxItem(ctx, it.ID); got.Text != "buy flux and solder" {
		t.Fatalf("text = %q", got.Text)
	}

	// Routing a voice item to a note writes the transcript and the embed.
	if _, err := r.m.Route(ctx, []string{it.ID}, Destination{Kind: DestNote}); err != nil {
		t.Fatal(err)
	}
	if got := r.read(t, "Notes/Daily/2026-12-13.md"); !strings.Contains(got, "- 14:05 buy flux and solder\n  ![[Inbox/Voice memo 2026-12-13 1405.webm]]\n") {
		t.Fatalf("daily:\n%s", got)
	}
}

func TestVoiceMemoWithoutTranscriptionStillSaves(t *testing.T) {
	r := newRig(t, nil)
	it, err := r.m.SaveVoiceMemo(context.Background(), base64.StdEncoding.EncodeToString([]byte("x")), ".m4a")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(it.Path); err != nil {
		t.Fatal(err)
	}
	if err := r.m.Transcribe(context.Background(), it.ID); core.AsAppError(err) == nil {
		t.Fatal("no transcription engine should be reported")
	}
}

type fakeText struct {
	ready error
	reply string
	err   error
}

func (f fakeText) Ready() (string, error) { return "m", f.ready }
func (f fakeText) Complete(context.Context, core.CompletionRequest) (string, error) {
	return f.reply, f.err
}
func (f fakeText) ContextTokens() int { return 4096 }

func TestSuggest(t *testing.T) {
	for _, tc := range []struct {
		name string
		g    core.TextGenerator
		want string
	}{
		{"no model at all", nil, ""},
		{"model not ready", fakeText{ready: errors.New("download a model")}, ""},
		{"later", fakeText{reply: `{"destination":"later"}`}, "later"},
		{"nonsense", fakeText{reply: `{"destination":"trash"}`}, ""},
		{"not json", fakeText{reply: `sure! note`}, ""},
		{"engine error", fakeText{err: errors.New("busy")}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t, func(d *Deps) { d.Text = tc.g })
			res, _ := r.m.Capture(context.Background(), CaptureRequest{Text: "great video on tube amps https://example.com"})
			got, err := r.m.Suggest(context.Background(), res.Items[0].ID)
			if err != nil || got != tc.want {
				t.Fatalf("suggest = %q, %v", got, err)
			}
		})
	}
}

func TestProjectTagAndNoteName(t *testing.T) {
	for in, want := range map[string]string{"Amp build": "#amp-build", "  ": "", "C++ / Rust!": "#c-rust", "Über": "#über"} {
		if got := projectTag(in); got != want {
			t.Errorf("projectTag(%q) = %q, want %q", in, got, want)
		}
	}
	for in, want := range map[string]string{"a/b:c": "a b c", "CON": "CON note", "...": "Inbox", strings.Repeat("é", 80): strings.Repeat("é", 60)} {
		if got := noteFileName(in); got != want {
			t.Errorf("noteFileName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestStepAndJob(t *testing.T) {
	r := newRig(t, nil)
	reg := core.NewRegistry()
	if err := Register(reg, r.m); err != nil {
		t.Fatal(err)
	}
	runner := pipeline.New(pipeline.Config{Reg: reg})
	var st *core.StepType
	for _, s := range runner.Catalog() {
		if s.ID == ModuleID {
			s := s
			st = &s
		}
	}
	if st == nil || !st.Auto {
		t.Fatalf("Add to Inbox must be an automatic pipeline step: %+v", st)
	}

	info, err := r.m.DescribeStep(nil)
	if err != nil || !info.NoFiles {
		t.Fatalf("describe = %+v %v", info, err)
	}
	if _, err := r.m.DescribeStep([]byte(`{"nope":1}`)); core.AsAppError(err) == nil {
		t.Fatal("unknown option")
	}

	if _, err := r.m.PrepareStep(context.Background(), core.StepRequest{Options: []byte(`{}`)}); core.AsAppError(err) == nil {
		t.Fatal("nothing to add")
	}
	jobs, err := r.m.PrepareStep(context.Background(), core.StepRequest{
		Options: []byte(`{"text":"saw {name}.{ext}","project":"{proj}"}`),
		Item: core.StepItem{
			Files: []core.RunFile{{Path: "C:/x/pic.png", Name: "pic.png"}},
			Vars:  map[string]string{"proj": " Amp "},
		},
	})
	if err != nil || len(jobs) != 1 {
		t.Fatalf("prepare = %+v %v", jobs, err)
	}
	if o := jobs[0].Options.(Options); o.Text != "saw pic.png" || o.Project != "Amp" || len(jobs[0].Inputs) != 1 {
		t.Fatalf("prepared = %+v", jobs[0])
	}

	// Run: a file is copied into the output folder and becomes an item; text becomes one too.
	src := filepath.Join(t.TempDir(), "doc.txt")
	_ = os.WriteFile(src, []byte("hi"), 0o644)
	out := filepath.Join(r.lib, "Inbox")
	_ = os.MkdirAll(out, 0o755)
	var registered []string
	jc := core.NewJobContext(core.JobContext{
		ID: "j", ModuleID: ModuleID, Inputs: []string{src}, OutputDir: out,
		Options: []byte(`{"text":"https://example.com/a","project":"Amp"}`),
	}, core.JobHooks{
		Output: func(p string) (core.Output, error) {
			registered = append(registered, p)
			return core.Output{Path: p}, nil
		},
	})
	if err := r.m.Run(context.Background(), jc); err != nil {
		t.Fatal(err)
	}
	items, _ := r.m.List(context.Background(), true)
	if len(items) != 2 || len(registered) != 1 || registered[0] != filepath.Join(out, "doc.txt") {
		t.Fatalf("items = %+v registered = %v", items, registered)
	}
	kinds := map[store.InboxKind]bool{}
	for _, it := range items {
		kinds[it.Kind] = true
		if it.Project != "Amp" || it.Source != "pipeline" {
			t.Fatalf("item = %+v", it)
		}
	}
	if !kinds[store.InboxLink] || !kinds[store.InboxFile] {
		t.Fatalf("kinds = %v", kinds)
	}
	if err := r.m.Validate(nil, []byte(`{}`)); core.AsAppError(err) == nil {
		t.Fatal("a job with nothing to add must be refused")
	}
}

// A destination that fails leaves the items open, and one with no hook says so.
func TestRouteLaterAndBoardFailLeaveItemsOpen(t *testing.T) {
	boom := errors.New("later is down")
	r := newRig(t, func(d *Deps) {
		d.Later = func(context.Context, []Item) error { return boom }
	})
	ctx := context.Background()
	res, err := r.m.Capture(ctx, CaptureRequest{Kind: CaptureText, Text: "x"})
	if err != nil {
		t.Fatal(err)
	}
	id := res.Items[0].ID
	if _, err := r.m.Route(ctx, []string{id}, Destination{Kind: DestLater}); !errors.Is(err, boom) {
		t.Fatalf("err = %v", err)
	}
	if _, err := r.m.Route(ctx, []string{id}, Destination{Kind: DestBoard}); core.AsAppError(err) == nil {
		t.Fatal("no board hook: want an app error")
	}
	if open, _ := r.m.List(ctx, true); len(open) != 1 {
		t.Fatalf("open = %d, want the item still open", len(open))
	}
}
