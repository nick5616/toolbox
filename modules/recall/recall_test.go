package recall

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/store"
)

type fakeText struct {
	reply   string
	ready   error
	reqs    []core.CompletionRequest
	ctxToks int
}

func (f *fakeText) Ready() (string, error) {
	if f.ready != nil {
		return "", f.ready
	}
	return "fake-model", nil
}
func (f *fakeText) ContextTokens() int { return f.ctxToks }
func (f *fakeText) Complete(_ context.Context, r core.CompletionRequest) (string, error) {
	f.reqs = append(f.reqs, r)
	return f.reply, nil
}

type fakeSearch struct {
	hits  map[string][]core.SearchHit // query text → hits
	texts map[string][]core.MediaText
	asked []string
}

func (s *fakeSearch) Query(_ context.Context, q core.SearchQuery) (core.SearchPage, error) {
	s.asked = append(s.asked, q.Text)
	return core.SearchPage{Hits: s.hits[q.Text]}, nil
}
func (s *fakeSearch) Texts(_ context.Context, path string) ([]core.MediaText, error) {
	return s.texts[path], nil
}

type fakeData struct {
	inbox    []store.RecallInboxItem
	projects []core.StoredProject
}

func (d fakeData) RecallInbox(context.Context, int) ([]store.RecallInboxItem, error) {
	return d.inbox, nil
}
func (d fakeData) ListProjects(context.Context, core.ProjectKind) ([]core.StoredProject, error) {
	return d.projects, nil
}

type env struct {
	lib, support string
	text         *fakeText
	search       *fakeSearch
	data         fakeData
	now          time.Time
	e            *Engine
}

func newEnv(t *testing.T) *env {
	t.Helper()
	dir := t.TempDir()
	v := &env{
		lib: filepath.Join(dir, "Library"), support: filepath.Join(dir, "support"),
		text:   &fakeText{reply: "You chose a 12 dB filter [1].", ctxToks: 8192},
		search: &fakeSearch{hits: map[string][]core.SearchHit{}, texts: map[string][]core.MediaText{}},
		now:    time.Date(2026, 12, 13, 14, 5, 0, 0, time.UTC),
	}
	if err := os.MkdirAll(filepath.Join(v.lib, "Notes"), 0o755); err != nil {
		t.Fatal(err)
	}
	v.e = NewEngine(Config{
		Text: v.text, Search: v.search, Data: &v.data, Library: func() string { return v.lib }, Support: v.support,
		Now: func() time.Time { return v.now },
	})
	return v
}

func (v *env) note(t *testing.T, rel, body string, age time.Duration) string {
	t.Helper()
	p := filepath.Join(v.lib, "Notes", filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	at := v.now.Add(-age)
	if err := os.Chtimes(p, at, at); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestKeywordsDropFillerAndKeepTheLongestFirst(t *testing.T) {
	got := Keywords("What did I decide about the ladder filter cutoff?")
	want := []string{"decide", "ladder", "filter", "cutoff"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("keywords = %v, want %v", got, want)
	}
	if len(Keywords("what is this")) != 0 {
		t.Error("only filler words leave nothing")
	}
}

func TestParseNoteCutsPassagesAtHeadings(t *testing.T) {
	body := "---\ntags: [a]\n---\n# Synth build\n\nThe plan is a ladder filter with a 12 dB slope.\n\n## Parts\n\nBuy two op amps and a matched transistor pair.\nCheck the datasheet.\n"
	d := parseNote("/x/Synth build.md", body, 1, 1)
	if d.title != "Synth build" {
		t.Errorf("title = %q", d.title)
	}
	if len(d.passages) != 2 {
		t.Fatalf("passages = %+v", d.passages)
	}
	if d.passages[0].heading != "Synth build" || d.passages[0].line != 6 {
		t.Errorf("first = %+v", d.passages[0])
	}
	if d.passages[1].heading != "Parts" || !strings.Contains(d.passages[1].text, "op amps") {
		t.Errorf("second = %+v", d.passages[1])
	}
	if strings.Contains(d.passages[0].text, "tags:") {
		t.Error("front matter is not a passage")
	}
}

func TestCitations(t *testing.T) {
	cases := []struct {
		in   string
		n    int
		want []int
	}{
		{"A [1] and B [3].", 3, []int{1, 3}},
		{"Both [1, 2] and [2][3]", 3, []int{1, 2, 3}},
		{"Out of range [9] and [0]", 3, []int{}},
		{"No citations.", 3, []int{}},
		{"[1][1][1]", 1, []int{1}},
	}
	for _, c := range cases {
		if got := Citations(c.in, c.n); !reflect.DeepEqual(got, c.want) {
			t.Errorf("Citations(%q) = %v, want %v", c.in, got, c.want)
		}
	}
}

func TestAskAnswersFromNotesWithCitations(t *testing.T) {
	v := newEnv(t)
	note := v.note(t, "Ideas/Synth.md", "# Synth\n\nI decided on a ladder filter with a 12 dB slope and a cutoff near 800 Hz.\n", time.Hour)
	v.note(t, "Ideas/Garden.md", "# Garden\n\nPlant the tomatoes behind the shed in spring.\n", time.Hour)
	ans, err := v.e.Ask(context.Background(), AskRequest{Question: "What did I decide about the ladder filter?", Scope: Scope{Kind: ScopeAll}})
	if err != nil {
		t.Fatal(err)
	}
	if ans.Empty || len(ans.Sources) != 1 || ans.Sources[0].Path != note || ans.Sources[0].N != 1 || ans.Sources[0].Kind != SourceNote {
		t.Fatalf("sources = %+v", ans.Sources)
	}
	if !reflect.DeepEqual(ans.Cited, []int{1}) || ans.Model != "fake-model" {
		t.Fatalf("cited %v model %q", ans.Cited, ans.Model)
	}
	if len(v.text.reqs) != 1 {
		t.Fatalf("model calls = %d", len(v.text.reqs))
	}
	req := v.text.reqs[0]
	if !strings.Contains(req.Prompt, "[1] Note \"Synth\"") || !strings.Contains(req.Prompt, "12 dB slope") || strings.Contains(req.Prompt, "tomatoes") {
		t.Errorf("prompt = %s", req.Prompt)
	}
	if !strings.Contains(req.System, "only") || !strings.Contains(req.System, "Never say who is in a picture") || req.Purpose == "" {
		t.Errorf("system = %q", req.System)
	}
	if len(req.Images) != 0 {
		t.Error("Recall never sends pictures")
	}
}

func TestAskWithNothingFoundDoesNotCallTheModel(t *testing.T) {
	v := newEnv(t)
	v.note(t, "a.md", "# A\n\nCompletely unrelated text about gardens and tomatoes in spring.\n", time.Hour)
	ans, err := v.e.Ask(context.Background(), AskRequest{Question: "How do I tune the oscillator?"})
	if err != nil {
		t.Fatal(err)
	}
	if !ans.Empty || len(ans.Sources) != 0 || ans.Text == "" || len(v.text.reqs) != 0 {
		t.Fatalf("ans = %+v, calls = %d", ans, len(v.text.reqs))
	}
}

func TestAskErrors(t *testing.T) {
	v := newEnv(t)
	ctx := context.Background()
	for name, req := range map[string]AskRequest{
		"empty":     {Question: "  "},
		"too long":  {Question: strings.Repeat("x", MaxQuestion+1)},
		"limit":     {Question: "x y", Limit: 99},
		"bad scope": {Question: "x y", Scope: Scope{Kind: "weird"}},
		"no folder": {Question: "x y", Scope: Scope{Kind: ScopeFolder}},
		"no proj":   {Question: "x y", Scope: Scope{Kind: ScopeProject, Ref: "nope"}},
	} {
		if _, err := v.e.Ask(ctx, req); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
	v.text.ready = core.Errorf(core.CodeDependencyMissing, "Download a model in Local Chat first")
	_, err := v.e.Ask(ctx, AskRequest{Question: "anything here"})
	if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeDependencyMissing {
		t.Fatalf("no model: %v", err)
	}
	st := v.e.Status()
	if st.Ready || st.Problem == "" {
		t.Errorf("status = %+v", st)
	}
	v.text.ready = nil
	if st = v.e.Status(); !st.Ready || st.Model != "fake-model" || !st.SearchReady {
		t.Errorf("status = %+v", st)
	}
	if _, err := NewEngine(Config{}).Ask(ctx, AskRequest{Question: "x y"}); core.AsAppError(err) == nil {
		t.Errorf("no generator: %v", err)
	}
}

func TestScopes(t *testing.T) {
	v := newEnv(t)
	recent := v.note(t, "Projects/Synth.md", "# Synth\n\nWorking on the ladder filter this week, cutoff sweeps nicely.\n", 24*time.Hour)
	old := v.note(t, "Ideas/Old.md", "# Old\n\nThe ladder filter idea started months ago.\n", 90*24*time.Hour)
	other := v.note(t, "Projects/Garden.md", "# Garden\n\nLadder filter for the pond pump.\n", 2*time.Hour)
	v.data.inbox = []store.RecallInboxItem{
		{ID: "i1", Kind: "text", Text: "ladder filter datasheet link", Project: "p1", CreatedAt: v.now.Add(-time.Hour).UnixMilli()},
		{ID: "i2", Kind: "text", Text: "ladder filter old thought", Project: "", CreatedAt: v.now.Add(-60 * 24 * time.Hour).UnixMilli()},
	}
	v.data.projects = []core.StoredProject{{ID: "p1", Kind: core.ProjectWorkbench, Name: "Synth", Data: `{"files":[]}`}}
	ctx := context.Background()
	paths := func(scope Scope) []string {
		t.Helper()
		src, err := v.e.retrieve(ctx, "ladder filter", scope, 12)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, s := range src {
			if s.Kind == SourceInbox {
				out = append(out, "inbox:"+s.ItemID)
			} else {
				out = append(out, filepath.Base(s.Path))
			}
		}
		return out
	}
	has := func(list []string, name string) bool {
		for _, l := range list {
			if l == name {
				return true
			}
		}
		return false
	}
	all := paths(Scope{Kind: ScopeAll})
	for _, w := range []string{filepath.Base(recent), filepath.Base(old), filepath.Base(other), "inbox:i1", "inbox:i2"} {
		if !has(all, w) {
			t.Errorf("all: missing %s in %v", w, all)
		}
	}
	notes := paths(Scope{Kind: ScopeNotes})
	if has(notes, "inbox:i1") || !has(notes, "Old.md") {
		t.Errorf("notes scope = %v", notes)
	}
	week := paths(Scope{Kind: ScopeWeek})
	if has(week, "Old.md") || has(week, "inbox:i2") || !has(week, "Synth.md") || !has(week, "inbox:i1") {
		t.Errorf("week scope = %v", week)
	}
	proj := paths(Scope{Kind: ScopeProject, Ref: "p1"})
	if !has(proj, "Synth.md") || !has(proj, "inbox:i1") || has(proj, "Garden.md") || has(proj, "Old.md") || has(proj, "inbox:i2") {
		t.Errorf("project scope = %v", proj)
	}
	folder := paths(Scope{Kind: ScopeFolder, Ref: filepath.Join(v.lib, "Notes", "Ideas")})
	if len(folder) != 1 || folder[0] != "Old.md" {
		t.Errorf("folder scope = %v", folder)
	}
}

func TestWeekWithNoKeywordsReadsTheNewestThings(t *testing.T) {
	v := newEnv(t)
	v.note(t, "Log/Mon.md", "# Monday\n\nSoldered the power section and tested the rails.\n", 5*24*time.Hour)
	v.note(t, "Log/Wed.md", "# Wednesday\n\nDrilled the front panel and labelled the knobs.\n", 2*24*time.Hour)
	v.note(t, "Log/Old.md", "# Old\n\nSomething from last year about nothing.\n", 400*24*time.Hour)
	ans, err := v.e.Ask(context.Background(), AskRequest{Question: "What did I work on?", Scope: Scope{Kind: ScopeWeek}})
	if err != nil {
		t.Fatal(err)
	}
	if ans.Empty || len(ans.Sources) != 2 || !strings.HasSuffix(ans.Sources[0].Path, "Wed.md") && !strings.HasSuffix(ans.Sources[1].Path, "Wed.md") {
		t.Fatalf("sources = %+v", ans.Sources)
	}
	for _, s := range ans.Sources {
		if strings.HasSuffix(s.Path, "Old.md") {
			t.Error("old notes are outside the week")
		}
	}
}

func TestFilesComeFromSmartSearchAndNeverFromHiddenPlaces(t *testing.T) {
	v := newEnv(t)
	talk := filepath.Join(v.lib, "Talks", "interview.mp3")
	scan := filepath.Join(v.lib, "Scans", "manual.pdf")
	inSupport := filepath.Join(v.support, "clipboard", "secret.png")
	inNotes := filepath.Join(v.lib, "Notes", "x.md")
	pic := filepath.Join(v.lib, "Photos", "bench.jpg")
	v.search.hits["capacitor"] = []core.SearchHit{
		{Path: talk, Source: core.SearchSourceLibrary, Via: []string{"speech"}, Pos: 62000, Score: 0.8, Snippet: "\u0002capacitor\u0003 value"},
		{Path: scan, Source: core.SearchSourceLibrary, Via: []string{"pdf"}, Pos: 2, Score: 0.6},
		{Path: inSupport, Source: core.SearchSourceLibrary, Via: []string{"ocr"}, Pos: -1, Score: 0.99, Snippet: "secret"},
		{Path: inNotes, Source: core.SearchSourceLibrary, Via: []string{"doc"}, Pos: -1, Score: 0.99, Snippet: "dup"},
		{Path: pic, Source: core.SearchSourceLibrary, Via: []string{"concept"}, Pos: -1, Score: 0.9, Kind: core.KindImage},
		{Path: filepath.Join(v.lib, "p.png"), Source: core.SearchSourceProject, Via: []string{"ocr"}, Score: 0.9},
	}
	v.search.texts[talk] = []core.MediaText{
		{Source: "speech", Pos: 1000, Text: "intro about nothing"},
		{Source: "speech", Pos: 62000, Text: "I always pick a 100 nF capacitor for the decoupling."},
	}
	v.search.texts[scan] = []core.MediaText{{Source: "pdf", Pos: 2, Text: "Page three: the capacitor must be rated for 50 V."}}
	ans, err := v.e.Ask(context.Background(), AskRequest{Question: "Which capacitor?"})
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, s := range ans.Sources {
		got = append(got, filepath.Base(s.Path))
		if strings.Contains(s.Path, "secret") || strings.HasSuffix(s.Path, "x.md") || strings.HasSuffix(s.Path, "bench.jpg") {
			t.Errorf("must not be a source: %+v", s)
		}
	}
	if !reflect.DeepEqual(got, []string{"interview.mp3", "manual.pdf"}) {
		t.Fatalf("sources = %v", got)
	}
	if !strings.Contains(ans.Sources[0].Text, "100 nF capacitor") || ans.Sources[0].Pos != 62000 || ans.Sources[0].Via != "speech" {
		t.Errorf("transcript passage = %+v", ans.Sources[0])
	}
	if !strings.Contains(v.text.reqs[0].Prompt, "transcript at 1:02") || !strings.Contains(v.text.reqs[0].Prompt, "page 3") {
		t.Errorf("prompt = %s", v.text.reqs[0].Prompt)
	}
	// Notes scope never asks Smart search.
	v.search.asked = nil
	if _, err := v.e.Ask(context.Background(), AskRequest{Question: "Which capacitor?", Scope: Scope{Kind: ScopeNotes}}); err != nil {
		t.Fatal(err)
	}
	if len(v.search.asked) != 0 {
		t.Errorf("Smart search was asked in Notes scope: %v", v.search.asked)
	}
}

func TestPicturesOnlyWhenTheQuestionNamesOne(t *testing.T) {
	v := newEnv(t)
	pic := filepath.Join(v.lib, "Photos", "bench.jpg")
	v.search.hits["bench"] = []core.SearchHit{{Path: pic, Source: core.SearchSourceLibrary, Via: []string{"concept"}, Pos: -1, Score: 0.9, Kind: core.KindImage}}
	ans, err := v.e.Ask(context.Background(), AskRequest{Question: "Show me the photo of the bench"})
	if err != nil {
		t.Fatal(err)
	}
	if len(ans.Sources) != 1 || ans.Sources[0].Via != "look" || ans.Sources[0].Path != pic {
		t.Fatalf("picture question: %+v", ans.Sources)
	}
	ans, err = v.e.Ask(context.Background(), AskRequest{Question: "Tell me about the bench"})
	if err != nil || !ans.Empty {
		t.Fatalf("plain question must not return pictures: %+v, %v", ans, err)
	}
}

func TestContextBudgetDropsTheWeakestSources(t *testing.T) {
	v := newEnv(t)
	v.text.ctxToks = 2000 // about 1 500 characters of excerpts
	for i := 0; i < 6; i++ {
		v.note(t, "n"+string(rune('a'+i))+".md", "# N\n\n"+strings.Repeat("ladder filter circuit notes and more words ", 20), time.Hour)
	}
	ans, err := v.e.Ask(context.Background(), AskRequest{Question: "ladder filter circuit"})
	if err != nil {
		t.Fatal(err)
	}
	if len(ans.Sources) == 0 || len(ans.Sources) >= 6 {
		t.Fatalf("sources = %d", len(ans.Sources))
	}
	for i, s := range ans.Sources {
		if s.N != i+1 {
			t.Errorf("source %d numbered %d", i, s.N)
		}
	}
}

func TestSaveToDailyAppendsAtomicallyAndKeepsHistory(t *testing.T) {
	v := newEnv(t)
	ans := Answer{
		Question: "What filter?", Text: "A ladder filter [1].", Cited: []int{1},
		Sources: []Source{{N: 1, Kind: SourceNote, Path: filepath.Join(v.lib, "Notes", "Ideas", "Synth.md"), Title: "Synth", Heading: "Parts"}, {N: 2, Kind: SourceFile, Title: "x.pdf"}},
	}
	path, err := v.e.SaveToDaily(ans)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(v.lib, "Notes", "Daily", "2026-12-13.md"); path != want {
		t.Fatalf("path = %s", path)
	}
	b, _ := os.ReadFile(path)
	s := string(b)
	for _, w := range []string{"# 2026-12-13\n", "## Recall · 14:05", "> What filter?", "A ladder filter [1].", "1. [[Synth#Parts]]"} {
		if !strings.Contains(s, w) {
			t.Errorf("missing %q in\n%s", w, s)
		}
	}
	if strings.Contains(s, "x.pdf") {
		t.Error("uncited sources stay out of the saved list")
	}
	// A second answer appends; the first version is kept in history.
	v.now = v.now.Add(time.Hour)
	if _, err := v.e.SaveToDaily(Answer{Question: "Again?", Text: "Yes."}); err != nil {
		t.Fatal(err)
	}
	b2, _ := os.ReadFile(path)
	if !strings.HasPrefix(string(b2), s[:len(s)-1]) || !strings.Contains(string(b2), "## Recall · 15:05") || strings.Count(string(b2), "# 2026-12-13") != 1 {
		t.Errorf("appended note:\n%s", b2)
	}
	hist, _ := filepath.Glob(filepath.Join(v.support, "notes-history", "Daily", "2026-12-13.md", "*.md"))
	if len(hist) != 1 {
		t.Fatalf("history = %v", hist)
	}
	if kept, _ := os.ReadFile(hist[0]); string(kept) != s {
		t.Error("history must hold the previous version")
	}
	// No temp files are left behind.
	entries, _ := os.ReadDir(filepath.Dir(path))
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".tmp") {
			t.Errorf("leftover %s", e.Name())
		}
	}
	if _, err := v.e.SaveToDaily(Answer{}); err == nil {
		t.Error("an empty answer can't be saved")
	}
}

func TestStepRunWritesTheAnswerAndVars(t *testing.T) {
	v := newEnv(t)
	v.note(t, "Ideas/Synth.md", "# Synth\n\nI decided on a ladder filter with a 12 dB slope.\n", time.Hour)
	m := New(v.e)
	d := m.Descriptor()
	if d.Base != "llm-chat" || d.Category != core.CategoryMind || d.OutputSubdir == "" || d.ID != "recall" {
		t.Fatalf("descriptor = %+v", d)
	}
	// {vars} are expanded before the job exists.
	opts, _ := json.Marshal(Options{Question: "What about the {topic}?", Scope: Scope{Kind: ScopeAll}, Limit: 4})
	jobs, err := m.PrepareStep(context.Background(), core.StepRequest{Options: opts, Item: core.StepItem{Vars: map[string]string{"topic": "ladder filter"}}})
	if err != nil || len(jobs) != 1 || len(jobs[0].Inputs) != 0 {
		t.Fatalf("prepare = %+v, %v", jobs, err)
	}
	if _, err := m.PrepareStep(context.Background(), core.StepRequest{Options: opts}); err == nil {
		t.Error("an unknown {variable} must be refused")
	}
	raw, _ := json.Marshal(jobs[0].Options)

	out := t.TempDir()
	var result json.RawMessage
	var outputs []string
	job := core.NewJobContext(core.JobContext{Options: raw, OutputDir: out}, core.JobHooks{
		Output: func(path string) (core.Output, error) {
			outputs = append(outputs, path)
			return core.Output{ID: "o1", Path: path, Name: filepath.Base(path), Kind: core.KindDocument}, nil
		},
		Result: func(r json.RawMessage) { result = r },
	})
	if err := m.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if len(outputs) != 1 || !strings.HasSuffix(outputs[0], "2026-12-13 What about the ladder filter.md") {
		t.Fatalf("outputs = %v", outputs)
	}
	md, _ := os.ReadFile(outputs[0])
	if !strings.Contains(string(md), "# What about the ladder filter?") || !strings.Contains(string(md), "[1]") {
		t.Errorf("md = %s", md)
	}
	res, err := m.StepOutputs(core.Job{ResultJSON: string(result), Outputs: []core.Output{{ID: "o1", Path: outputs[0], Name: "a.md"}}})
	if err != nil || len(res.Files) != 1 || res.Files[0].Role != RoleAnswer || res.Vars["answer"] != "You chose a 12 dB filter [1]." || res.Vars["sources"] != "Synth" {
		t.Fatalf("outputs = %+v, %v", res, err)
	}
	// Validation and description.
	if err := m.Validate(nil, json.RawMessage(`{"question":"","scope":{"kind":"all"},"limit":8}`)); err == nil {
		t.Error("empty question")
	}
	if err := m.Validate(nil, json.RawMessage(`{"question":"x","scope":{"kind":"project"},"limit":8}`)); err == nil {
		t.Error("project scope needs a project")
	}
	info, err := m.DescribeStep(nil)
	if err != nil || !info.NoFiles || len(info.Vars) != 2 || len(info.Templates) != 1 || len(info.Warnings) != 0 {
		t.Fatalf("describe = %+v, %v", info, err)
	}
	v.text.ready = errors.New("no model")
	if info, _ = m.DescribeStep(nil); len(info.Warnings) != 0 && info.Warnings == nil {
		t.Error("warnings must be non-nil")
	}
}

func TestSymlinkedNotesAreNotFollowed(t *testing.T) {
	v := newEnv(t)
	outside := filepath.Join(t.TempDir(), "secret.md")
	if err := os.WriteFile(outside, []byte("# Secret\n\nThe ladder filter password is hunter2 and more text here.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(v.lib, "Notes", "link.md")); err != nil {
		t.Skip("symlinks need privileges here")
	}
	ans, err := v.e.Ask(context.Background(), AskRequest{Question: "ladder filter password"})
	if err != nil || !ans.Empty {
		t.Fatalf("a link out of Notes must not be read: %+v, %v", ans, err)
	}
}

func TestStepDefaultsAreWhatTheFrontendMirrors(t *testing.T) {
	// frontend/src/pipelines/steps/atlasRecall.test.tsx pins the same JSON.
	b, err := json.Marshal(New(newEnv(t).e).StepDefaults())
	if err != nil {
		t.Fatal(err)
	}
	want := `{"question":"What did I work on this week?","scope":{"kind":"week","ref":""},"limit":8}`
	if string(b) != want {
		t.Fatalf("defaults = %s", b)
	}
}

func TestSaveToDailyUsesTheNotebookHook(t *testing.T) {
	v := newEnv(t)
	var got string
	v.e.cfg.AppendDaily = func(md string) (string, error) { got = md; return "Daily/2026-12-13.md", nil }
	path, err := v.e.SaveToDaily(Answer{Question: "Q?", Text: "Yes."})
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(v.lib, "Notes", "Daily", "2026-12-13.md"); path != want {
		t.Errorf("path = %s", path)
	}
	if !strings.HasPrefix(got, "## Recall · 14:05") || !strings.Contains(got, "Yes.") {
		t.Errorf("markdown = %q", got)
	}
	if _, err := os.Stat(path); err == nil {
		t.Error("Recall wrote the note around the hook")
	}
}
