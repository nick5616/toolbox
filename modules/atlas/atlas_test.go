package atlas

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/store"
)

type fixture struct {
	path     string
	db       *store.DB
	lib      string
	b        *Builder
	now      time.Time
	a, b2, c string // library files
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "t.db")
	db, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	lib := filepath.Join(dir, "Library")
	if err := os.MkdirAll(filepath.Join(lib, "Notes", "Projects"), 0o755); err != nil {
		t.Fatal(err)
	}
	f := &fixture{path: dbPath, db: db, lib: lib, now: time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)}
	f.a = filepath.Join(lib, "Stems", "song.wav")
	f.b2 = filepath.Join(lib, "Stems", "song vocals.wav")
	f.c = filepath.Join(lib, "Images", "cover.png")
	f.b = NewBuilder(Config{
		Source:  db,
		Library: func() string { return lib },
		Now:     func() time.Time { return f.now },
		Tools: func() []core.Descriptor {
			return []core.Descriptor{
				{ID: "stems", Name: "Stems", Status: core.StatusReady},
				{ID: "gif", Name: "GIF", Status: core.StatusReady},
				{ID: "hidden-one", Name: "Hidden", Status: core.StatusReady, Hidden: true},
			}
		},
	})
	return f
}

func (f *fixture) out(t *testing.T, path, module string, at int64) core.Output {
	t.Helper()
	o, err := f.db.UpsertOutput(context.Background(), core.Output{
		ID: core.NewID(), ModuleID: module, Path: path, Name: filepath.Base(path), Kind: core.KindForPath(path), CreatedAt: at, Tags: []string{},
	})
	if err != nil {
		t.Fatal(err)
	}
	return o
}

func (f *fixture) exec(t *testing.T, q string, args ...any) {
	t.Helper()
	// store.DB hides its writer; the graph tables are plain SQL, so go through a side connection.
	if err := execSQL(f.path, q, args...); err != nil {
		t.Fatal(err)
	}
}

func find(g Graph, id string) int {
	for i, n := range g.Nodes {
		if n.ID() == id {
			return i
		}
	}
	return -1
}

func hasEdge(g Graph, a, b string, kind EdgeKind) bool {
	ia, ib := find(g, a), find(g, b)
	for _, e := range g.Edges {
		if e.Kind == kind && ((e.A == ia && e.B == ib) || (e.A == ib && e.B == ia)) && ia >= 0 && ib >= 0 {
			return true
		}
	}
	return false
}

func populate(t *testing.T, f *fixture) (song, vocals, cover core.Output) {
	t.Helper()
	ms := f.now.UnixMilli()
	song = f.out(t, f.a, "stems", ms-1000)
	vocals = f.out(t, f.b2, "stems", ms-500)
	cover = f.out(t, f.c, "gif", ms-100000)
	if err := f.db.AddOutputInputs(context.Background(), vocals.ID, []string{f.a}); err != nil {
		t.Fatal(err)
	}
	proj := map[string]any{"name": "Synth", "files": []any{map[string]any{"path": f.c}, map[string]any{"path": "relative/skip.png"}}}
	pj, _ := json.Marshal(proj)
	if err := f.db.PutProject(context.Background(), core.StoredProject{ID: "p1", Kind: core.ProjectWorkbench, Name: "Synth", Data: string(pj), CreatedAt: 1, UpdatedAt: ms - 2000}); err != nil {
		t.Fatal(err)
	}
	f.exec(t, `INSERT INTO notes (path, title, mtime, size, daily) VALUES ('Ideas/Synth idea.md', 'Synth idea', ?, 1, ''), ('Projects/Synth.md', 'Synth', ?, 1, ''), ('Daily/2026-12-13.md', '2026-12-13', ?, 1, '2026-12-13')`, ms-3000, ms-4000, ms-10)
	f.exec(t, `INSERT INTO note_links (src, target, kind, heading) VALUES ('Daily/2026-12-13.md', 'Synth idea', 'link', ''), ('Ideas/Synth idea.md', 'Projects/Synth', 'link', 'Goal'), ('Ideas/Synth idea.md', 'Stems/song.wav', 'embed', ''), ('Ideas/Synth idea.md', 'Nowhere', 'link', '')`)
	f.exec(t, `INSERT INTO note_tags (note, tag) VALUES ('Ideas/Synth idea.md', 'music')`)
	return
}

func TestAllBuildsEveryKindOfNodeAndEdge(t *testing.T) {
	f := newFixture(t)
	populate(t, f)
	g, err := f.b.All(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	if g.Truncated || g.Center != -1 {
		t.Fatalf("truncated %v center %d", g.Truncated, g.Center)
	}
	for _, id := range []string{"tool:stems", "tool:gif", "note:Ideas/Synth idea.md", "tag:music", "project:p1", "file:" + f.a, "file:" + f.c} {
		if find(g, id) < 0 {
			t.Errorf("missing node %s", id)
		}
	}
	if find(g, "tool:hidden-one") >= 0 {
		t.Error("hidden tools are not nodes")
	}
	checks := []struct {
		a, b string
		k    EdgeKind
	}{
		{"file:" + f.a, "file:" + f.b2, EdgeLineage},
		{"tool:stems", "file:" + f.a, EdgeMadeBy},
		{"note:Daily/2026-12-13.md", "note:Ideas/Synth idea.md", EdgeLink},
		{"note:Ideas/Synth idea.md", "note:Projects/Synth.md", EdgeLink},
		{"note:Ideas/Synth idea.md", "file:" + f.a, EdgeEmbed},
		{"note:Ideas/Synth idea.md", "tag:music", EdgeTag},
		{"project:p1", "file:" + f.c, EdgeProjectFile},
		{"project:p1", "note:Projects/Synth.md", EdgeProjectNote},
	}
	for _, c := range checks {
		if !hasEdge(g, c.a, c.b, c.k) {
			t.Errorf("missing %s edge %s - %s", c.k, c.a, c.b)
		}
	}
	// Unresolved links never make ghost nodes; relative project paths are ignored.
	for _, n := range g.Nodes {
		if strings.Contains(n.Ref, "Nowhere") || strings.Contains(n.Ref, "skip.png") {
			t.Errorf("ghost node %+v", n)
		}
	}
	// Notes and files carry the path to open them by.
	if n := g.Nodes[find(g, "note:Ideas/Synth idea.md")]; n.Path != filepath.Join(f.lib, "Notes", "Ideas", "Synth idea.md") {
		t.Errorf("note path = %q", n.Path)
	}
	if n := g.Nodes[find(g, "file:"+f.a)]; n.Path != f.a {
		t.Errorf("file path = %q", n.Path)
	}
	if n := g.Nodes[find(g, "tool:stems")]; n.Path != "" {
		t.Errorf("tool path = %q", n.Path)
	}
	// Degrees count edges within the graph.
	if n := g.Nodes[find(g, "note:Ideas/Synth idea.md")]; n.Deg != 4 {
		t.Errorf("deg = %d, want 4", n.Deg)
	}
}

func TestAllLimitKeepsTheMostRecent(t *testing.T) {
	f := newFixture(t)
	populate(t, f)
	g, err := f.b.All(context.Background(), 4)
	if err != nil {
		t.Fatal(err)
	}
	if !g.Truncated || len(g.Nodes) != 4 || g.Total <= 4 {
		t.Fatalf("truncated %v nodes %d total %d", g.Truncated, len(g.Nodes), g.Total)
	}
	if find(g, "note:Daily/2026-12-13.md") < 0 {
		t.Error("the newest node must stay")
	}
	for _, e := range g.Edges {
		if e.A >= len(g.Nodes) || e.B >= len(g.Nodes) {
			t.Fatalf("edge out of range: %+v", e)
		}
	}
}

func TestAround(t *testing.T) {
	f := newFixture(t)
	populate(t, f)
	ctx := context.Background()
	g, err := f.b.Around(ctx, "file:"+f.a, 1)
	if err != nil {
		t.Fatal(err)
	}
	if g.Center < 0 || g.Nodes[g.Center].Ref != f.a {
		t.Fatalf("center = %d", g.Center)
	}
	for _, id := range []string{"file:" + f.b2, "tool:stems", "note:Ideas/Synth idea.md"} {
		if find(g, id) < 0 {
			t.Errorf("1 hop: missing %s", id)
		}
	}
	if find(g, "note:Daily/2026-12-13.md") >= 0 {
		t.Error("1 hop must not reach the daily note")
	}
	g2, err := f.b.Around(ctx, "file:"+f.a, 2)
	if err != nil {
		t.Fatal(err)
	}
	if find(g2, "note:Daily/2026-12-13.md") < 0 || find(g2, "tag:music") < 0 {
		t.Error("2 hops should reach the daily note and the tag")
	}
	// A file nothing knows about is the centre of its own view.
	lone, err := f.b.Around(ctx, "file:"+filepath.Join(f.lib, "x.txt"), 2)
	if err != nil || len(lone.Nodes) != 1 || lone.Center != 0 {
		t.Fatalf("lone = %+v, %v", lone, err)
	}
	if _, err := f.b.Around(ctx, "note:missing.md", 2); err == nil {
		t.Error("an unknown note must be an error")
	}
}

func TestTimelineOnlyHoldsTheWeek(t *testing.T) {
	f := newFixture(t)
	populate(t, f)
	week := startOfWeek(f.now).UnixMilli()
	g, err := f.b.Timeline(context.Background(), week)
	if err != nil {
		t.Fatal(err)
	}
	if find(g, "file:"+f.a) < 0 || find(g, "note:Daily/2026-12-13.md") < 0 {
		t.Error("this week's things belong")
	}
	if find(g, "file:"+f.c) < 0 {
		// cover.png was made 100 s before now: same week.
		t.Error("cover.png is from this week")
	}
	prev, err := f.b.Timeline(context.Background(), week-weekMs)
	if err != nil || len(prev.Nodes) != 0 {
		t.Fatalf("last week = %+v, %v", prev.Nodes, err)
	}
}

func TestRunningGlows(t *testing.T) {
	f := newFixture(t)
	populate(t, f)
	f.exec(t, `INSERT INTO jobs (id, module_id, title, status, inputs, created_at) VALUES ('j1','stems','',  'running', ?, 1)`, `["`+strings.ReplaceAll(f.a, `\`, `\\`)+`"]`)
	g, err := f.b.All(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	if !g.Nodes[find(g, "tool:stems")].Running || !g.Nodes[find(g, "file:"+f.a)].Running {
		t.Error("the running job's tool and input glow")
	}
	if g.Nodes[find(g, "tool:gif")].Running {
		t.Error("gif is idle")
	}
	ids, err := f.b.Running(context.Background())
	if err != nil || len(ids) != 2 {
		t.Fatalf("running = %v, %v", ids, err)
	}
}

type fakeSearch struct {
	hits []core.SearchHit
	q    []core.SearchQuery
}

func (s *fakeSearch) Query(_ context.Context, q core.SearchQuery) (core.SearchPage, error) {
	s.q = append(s.q, q)
	return core.SearchPage{Hits: s.hits}, nil
}

func TestRelated(t *testing.T) {
	f := newFixture(t)
	populate(t, f)
	other := filepath.Join(f.lib, "Images", "alike.png")
	fs := &fakeSearch{hits: []core.SearchHit{
		{Path: f.a, Source: core.SearchSourceLibrary, Score: 1}, // the input itself
		{Path: other, Source: core.SearchSourceLibrary, Score: 0.9, Via: []string{"concept"}},
		{Path: filepath.Join(f.lib, "p.png"), Source: core.SearchSourceProject, Score: 0.9},
	}}
	items, err := f.b.Related(context.Background(), f.a, 10, fs)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) == 0 || items[0].Path != f.b2 {
		t.Fatalf("lineage should rank first: %+v", items)
	}
	byPath := map[string]RelatedItem{}
	for _, it := range items {
		byPath[it.Path] = it
		if it.Path == f.a {
			t.Error("the input is never related to itself")
		}
		if it.Kind == "" || it.Name == "" || len(it.Why) == 0 || it.Score <= 0 || it.Score > 1 {
			t.Errorf("bad item %+v", it)
		}
	}
	if _, ok := byPath[other]; !ok || byPath[other].Why[0] != "looks alike" {
		t.Errorf("similarity hit missing: %+v", byPath[other])
	}
	note := filepath.Join(f.lib, "Notes", "Ideas", "Synth idea.md")
	if it, ok := byPath[note]; !ok || it.Kind != "note" {
		t.Errorf("the embedding note should be related: %+v", items)
	}
	for _, it := range items {
		if strings.Contains(it.Path, "p.png") {
			t.Error("project-source hits are not library files")
		}
	}
	// A note asks Smart search by its title, and limit applies.
	fs.q = nil
	items, err = f.b.Related(context.Background(), note, 1, fs)
	if err != nil || len(items) != 1 {
		t.Fatalf("limit: %+v, %v", items, err)
	}
	if len(fs.q) != 1 || fs.q[0].Text != "Synth idea" || fs.q[0].Similar != "" {
		t.Fatalf("note query = %+v", fs.q)
	}
	// No searcher: graph only.
	if items, err = f.b.Related(context.Background(), f.a, 10, nil); err != nil || len(items) == 0 {
		t.Fatalf("graph only: %+v, %v", items, err)
	}
}

func TestNodeFor(t *testing.T) {
	f := newFixture(t)
	if got := f.b.NodeFor(filepath.Join(f.lib, "Notes", "Ideas", "x.md")); got != "note:Ideas/x.md" {
		t.Errorf("note = %q", got)
	}
	p := filepath.Join(f.lib, "Stems", "a.wav")
	if got := f.b.NodeFor(p); got != "file:"+p {
		t.Errorf("file = %q", got)
	}
	if f.b.NodeFor("") != "" {
		t.Error("empty")
	}
}

func TestProjectFilesFindsAbsolutePathsAnywhere(t *testing.T) {
	abs := filepath.Join(t.TempDir(), "a.png")
	doc, _ := json.Marshal(map[string]any{"a": []any{abs, "rel/b.png", map[string]any{"p": abs}}, "n": 3})
	got := projectFiles(string(doc))
	if len(got) != 1 || got[0] != abs {
		t.Fatalf("got %v", got)
	}
	if projectFiles("not json") != nil {
		t.Error("bad json")
	}
}

func TestRunWritesTheListAndResult(t *testing.T) {
	f := newFixture(t)
	populate(t, f)
	m := New(f.b, nil)
	out := t.TempDir()
	var result json.RawMessage
	var outputs []string
	opts, _ := json.Marshal(Options{Limit: 5, Similar: false})
	job := core.NewJobContext(core.JobContext{Inputs: []string{f.a}, Options: opts, OutputDir: out, TempDir: t.TempDir()}, core.JobHooks{
		OutputFrom: func(path string, inputs []string) (core.Output, error) {
			outputs = append(outputs, path)
			return core.Output{ID: "o1", Path: path, Name: filepath.Base(path), Kind: core.KindDocument}, nil
		},
		Result: func(r json.RawMessage) { result = r },
	})
	if err := m.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if len(outputs) != 1 || filepath.Base(outputs[0]) != "Related to song.md" {
		t.Fatalf("outputs = %v", outputs)
	}
	md, err := os.ReadFile(outputs[0])
	if err != nil || !strings.Contains(string(md), "song vocals.wav") || !strings.Contains(string(md), "[[Synth idea]]") {
		t.Fatalf("md = %q, %v", md, err)
	}
	var r Result
	if err := json.Unmarshal(result, &r); err != nil || len(r.Items) == 0 || r.Input != f.a {
		t.Fatalf("result = %s, %v", result, err)
	}
	// StepOutputs reads it back: related files carry no output ID.
	res, err := m.StepOutputs(core.Job{ResultJSON: string(result), Outputs: []core.Output{{ID: "o1", Path: outputs[0], Name: "Related to song.md", Kind: core.KindDocument}}})
	if err != nil {
		t.Fatal(err)
	}
	var related, list int
	for _, rf := range res.Files {
		switch rf.Role {
		case RoleRelated:
			related++
			if rf.OutputID != "" {
				t.Errorf("related file %s must not carry an output ID", rf.Path)
			}
		case RoleList:
			list++
		}
	}
	if related != len(r.Items) || list != 1 || res.Vars["count"] != strconv.Itoa(len(r.Items)) {
		t.Fatalf("files = %+v vars = %v", res.Files, res.Vars)
	}
}

func TestValidateAndStep(t *testing.T) {
	f := newFixture(t)
	m := New(f.b, nil)
	file := filepath.Join(t.TempDir(), "a.txt")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	good, _ := json.Marshal(DefaultOptions())
	if err := m.Validate([]string{file}, good); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct {
		in   []string
		opts string
	}{
		"no input":    {nil, string(good)},
		"missing":     {[]string{file + ".nope"}, string(good)},
		"link":        {[]string{"https://x.y/z"}, string(good)},
		"limit zero":  {[]string{file}, `{"limit":0,"similar":true}`},
		"unknown key": {[]string{file}, `{"limit":3,"bogus":1}`},
	} {
		if err := m.Validate(c.in, json.RawMessage(c.opts)); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
	info, err := m.DescribeStep(nil)
	if err != nil || !info.Accepts.Any || len(info.Produces) != 2 || len(info.Vars) != 2 {
		t.Fatalf("describe = %+v, %v", info, err)
	}
	jobs, err := m.PrepareStep(context.Background(), core.StepRequest{Item: core.StepItem{Files: []core.RunFile{{Path: "/a"}, {Path: "/b"}}}})
	if err != nil || len(jobs) != 2 {
		t.Fatalf("prepare = %+v, %v", jobs, err)
	}
	if _, err := m.PrepareStep(context.Background(), core.StepRequest{}); err == nil {
		t.Error("no files is an error")
	}
	d := m.Descriptor()
	if d.Category != core.CategoryMind || d.ID != "atlas" || d.OutputSubdir == "" || !d.Accepts.Any {
		t.Errorf("descriptor = %+v", d)
	}
}

func TestStepDefaultsAreWhatTheFrontendMirrors(t *testing.T) {
	// frontend/src/pipelines/steps/atlasRecall.test.tsx pins the same JSON.
	b, err := json.Marshal(New(NewBuilder(Config{}), nil).StepDefaults())
	if err != nil {
		t.Fatal(err)
	}
	if string(b) != `{"limit":10,"similar":true}` {
		t.Fatalf("defaults = %s", b)
	}
}

// The graph for a big library must come back fast: the renderer's budget is
// 20 000 nodes, and building them is Go's share of "opens in a moment".
func TestAllWithTwentyThousandFiles(t *testing.T) {
	if testing.Short() {
		t.Skip("slow")
	}
	f := newFixture(t)
	c, err := sql.Open("sqlite", f.path)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	tx, err := c.Begin()
	if err != nil {
		t.Fatal(err)
	}
	now := f.now.UnixMilli()
	for i := 0; i < 20000; i++ {
		id := fmt.Sprintf("o%06d", i)
		mod := []string{"stems", "gif"}[i%2]
		if _, err := tx.Exec(`INSERT INTO outputs (id, module_id, path, name, kind, size_bytes, created_at) VALUES (?,?,?,?,?,?,?)`,
			id, mod, filepath.Join(f.lib, "Out", fmt.Sprintf("f%06d.png", i)), fmt.Sprintf("f%06d.png", i), "image", 1, now-int64(i)*1000); err != nil {
			t.Fatal(err)
		}
		if i > 0 && i%3 != 0 {
			if _, err := tx.Exec(`INSERT INTO output_inputs (output_id, input_path) VALUES (?,?)`, id, filepath.Join(f.lib, "Out", fmt.Sprintf("f%06d.png", i-1))); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	g, err := f.b.All(context.Background(), 0)
	took := time.Since(start)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("All(20 000 files): %d nodes, %d edges in %v", len(g.Nodes), len(g.Edges), took)
	if len(g.Nodes) < 20000 || len(g.Edges) < 20000 {
		t.Fatalf("nodes %d edges %d", len(g.Nodes), len(g.Edges))
	}
	if took > 3*time.Second {
		t.Errorf("took %v", took)
	}
}
