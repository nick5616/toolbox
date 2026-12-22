package arrangework

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/sidecar"
)

type call struct {
	method string
	paths  []string
	roles  []string
	bpm    float64
}

// fakeEngine writes a small track.json where arrange.prepare would.
type fakeEngine struct {
	mu    sync.Mutex
	calls []call
	err   error
	mute  bool // answer without writing anything
}

func (f *fakeEngine) Call(_ context.Context, method string, params any, on func(sidecar.Event)) (json.RawMessage, error) {
	raw, _ := json.Marshal(params)
	var p struct {
		BPM   float64 `json:"bpm"`
		Files []struct {
			Path, OutDir, Role, FileKey string
		} `json:"files"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	c := call{method: method, bpm: p.BPM}
	for _, x := range p.Files {
		c.paths = append(c.paths, filepath.Base(x.Path))
		c.roles = append(c.roles, x.Role)
		if f.mute || f.err != nil {
			continue
		}
		t, _ := json.Marshal(arrange.Track{Version: 1, FileKey: x.FileKey, DurationMs: 8000, Key: "D minor",
			Grid: arrange.Grid{BPM: 120, Steady: true, Confirmed: true}, Body: arrange.Body{Version: 1, DurationMs: 8000}})
		if err := os.WriteFile(filepath.Join(x.OutDir, "track.json"), t, 0o644); err != nil {
			return nil, err
		}
	}
	f.mu.Lock()
	f.calls = append(f.calls, c)
	f.mu.Unlock()
	on(sidecar.Event{Kind: "progress", Pct: 0.5, Msg: "Listening"})
	return json.RawMessage(`{}`), f.err
}

type rec struct {
	result  PrepareResult
	pct     []float64
	toolErr error
}

func (r *rec) job() *core.JobContext {
	return core.NewJobContext(core.JobContext{ID: "j"}, core.JobHooks{
		Progress: func(p float64, _ string) { r.pct = append(r.pct, p) },
		Tool:     func(string) (string, error) { return "python", r.toolErr },
		Result:   func(raw json.RawMessage) { _ = json.Unmarshal(raw, &r.result) },
	})
}

func files(t *testing.T, names ...string) []string {
	t.Helper()
	dir := t.TempDir()
	out := make([]string, len(names))
	for i, n := range names {
		out[i] = filepath.Join(dir, n)
		if err := os.WriteFile(out[i], []byte("audio "+n), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return out
}

func run(t *testing.T, m *Module, r *rec, d PrepareData) error {
	t.Helper()
	raw, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	return runPrepare(context.Background(), m, r.job(), raw)
}

func data(group bool, bpm float64, paths ...string) PrepareData {
	d := PrepareData{Group: group, BPM: bpm}
	for _, p := range paths {
		d.Files = append(d.Files, PrepareFile{Path: p})
	}
	return d
}

func TestPrepareCachesAndGroups(t *testing.T) {
	p := files(t, "drums.wav", "bass.wav", "mystery.wav")
	engine := &fakeEngine{}
	m := New(Config{Engine: engine, CacheDir: t.TempDir()})
	steps := []struct {
		name   string
		data   PrepareData
		calls  [][]string // files per engine call this step makes
		cached []bool
	}{
		{"loose files go one by one", data(false, 0, p[0], p[2]), [][]string{{"drums.wav"}, {"mystery.wav"}}, []bool{false, false}},
		{"again is cached", data(false, 0, p[0], p[2]), nil, []bool{true, true}},
		{"a group is heard together, though one was cached", data(true, 0, p[0], p[1]), [][]string{{"drums.wav", "bass.wav"}}, []bool{false, false}},
		{"the same group is cached", data(true, 0, p[1], p[0]), nil, []bool{true, true}},
		{"one of the group alone keeps the shared grid", data(false, 0, p[0]), nil, []bool{true}},
		{"a given tempo listens again", data(false, 90, p[2]), [][]string{{"mystery.wav"}}, []bool{false}},
		{"forcing listens again", func() PrepareData { d := data(false, 0, p[0]); d.Force = true; return d }(), [][]string{{"drums.wav"}}, []bool{false}},
	}
	for _, s := range steps {
		before := len(engine.calls)
		r := &rec{}
		if err := run(t, m, r, s.data); err != nil {
			t.Fatalf("%s: %v", s.name, err)
		}
		var got [][]string
		for _, c := range engine.calls[before:] {
			got = append(got, c.paths)
		}
		if !reflect.DeepEqual(got, s.calls) {
			t.Errorf("%s: calls %v, want %v", s.name, got, s.calls)
		}
		var was []bool
		for _, f := range r.result.Files {
			was = append(was, f.Cached)
			if f.BPM != 120 || f.Key != "D minor" || f.FileKey == "" {
				t.Errorf("%s: result %+v", s.name, f)
			}
		}
		if !reflect.DeepEqual(was, s.cached) {
			t.Errorf("%s: cached %v, want %v", s.name, was, s.cached)
		}
	}
	if got := engine.calls[0].roles[0]; got != "drums" {
		t.Errorf("role guessed from the name = %q", got)
	}

	svc := NewService(m)
	if tr, err := svc.Track(p[0]); err != nil || tr == nil || tr.Key != "D minor" {
		t.Errorf("Track: %v %v", tr, err)
	}
	other := files(t, "new.wav")[0]
	if tr, err := svc.Track(other); err != nil || tr != nil {
		t.Errorf("unprepared Track: %v %v", tr, err)
	}
	b, err := svc.Bodies([]string{p[0], other, "/gone.wav"})
	if err != nil {
		t.Fatal(err)
	}
	if !b[p[0]].Prepared || b[p[0]].Bars != 4 || b[other].Prepared || b[other].Missing || !b["/gone.wav"].Missing {
		t.Errorf("Bodies: %+v", b)
	}
}

func TestPrepareFailures(t *testing.T) {
	p := files(t, "a.wav")
	for name, c := range map[string]struct {
		engine *fakeEngine
		tool   error
		path   string
		code   core.ErrorCode
	}{
		"engine not installed": {&fakeEngine{}, core.ErrDependencyMissing(sidecar.DepID, ""), p[0], core.CodeDependencyMissing},
		"engine fails":         {&fakeEngine{err: core.Errorf(core.CodeToolFailed, "boom")}, nil, p[0], core.CodeToolFailed},
		"engine says nothing":  {&fakeEngine{mute: true}, nil, p[0], core.CodeToolFailed},
		"file gone":            {&fakeEngine{}, nil, "/gone.wav", core.CodeNotFound},
	} {
		m := New(Config{Engine: c.engine, CacheDir: t.TempDir()})
		err := run(t, m, &rec{toolErr: c.tool}, data(false, 0, c.path))
		var ae *core.AppError
		if !errors.As(err, &ae) || ae.Code != c.code {
			t.Errorf("%s: %v, want %s", name, err, c.code)
		}
	}
}

func TestPrepareValidation(t *testing.T) {
	m := New(Config{CacheDir: t.TempDir()})
	p := files(t, "a.wav")
	for name, c := range map[string]struct {
		inputs []string
		data   PrepareData
		ok     bool
	}{
		"fine":         {p, data(false, 0, p[0]), true},
		"nothing":      {nil, PrepareData{}, false},
		"mismatched":   {p, data(false, 0, "/other.wav"), false},
		"silly tempo":  {p, data(false, 900, p[0]), false},
		"unknown role": {p, PrepareData{Files: []PrepareFile{{Path: p[0], Role: "kazoo"}}}, false},
	} {
		raw, _ := json.Marshal(c.data)
		opts, _ := json.Marshal(Options{Action: ActionPrepare, Data: raw})
		if err := m.Validate(c.inputs, opts); (err == nil) != c.ok {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestGroupSuggestions(t *testing.T) {
	items := []loopItem{
		{path: "/s/Song (Vocals).wav", dir: "/s", title: stemTitle("/s/Song (Vocals).wav"), ms: 200_000},
		{path: "/s/Song (Drums).wav", dir: "/s", title: stemTitle("/s/Song (Drums).wav"), ms: 200_000},
		{path: "/l/kickloop.wav", dir: "/l", ms: 8000},
		{path: "/l/pad.wav", dir: "/l", ms: 16000},
		{path: "/l/odd.wav", dir: "/l", ms: 7000},
		{path: "/l/one.wav", dir: "/l", ms: 400},
		{path: "/m/pad.wav", dir: "/m", ms: 8000},
	}
	want := [][]string{
		{"/s/Song (Drums).wav", "/s/Song (Vocals).wav"}, {"/l/kickloop.wav", "/l/pad.wav"},
		{"/l/odd.wav"}, {"/l/one.wav"}, {"/m/pad.wav"},
	}
	if got := groupLoops(items); !reflect.DeepEqual(got, want) {
		t.Errorf("groups = %v", got)
	}
}
