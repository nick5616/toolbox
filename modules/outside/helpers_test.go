package outsidetool

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"toolbox/core"
	"toolbox/core/outside"
	"toolbox/core/proc"
)

// testEnv wires a Manager to a real Registry with fake runners (the real
// template, check and run code is core/outside's and is tested there).
type testEnv struct {
	t       *testing.T
	reg     *core.Registry
	mgr     *Manager
	root    string // <support>/outside-tools
	work    string // folder for tool folders
	checks  atomic.Int32
	checkFn func(m outside.Manifest, v outside.Vars) []outside.CheckResult

	mu       sync.Mutex
	changes  [][]string
	opened   []string
	noted    []string
	launched []proc.LaunchSpec

	// protoVars/cmdVars record what Run handed the runners.
	protoVars []outside.Vars
	cmdVars   []outside.Vars
	protoRes  outside.Result
	runErr    error
}

func newEnv(t *testing.T) *testEnv {
	t.Helper()
	e := &testEnv{t: t, reg: core.NewRegistry(), root: filepath.Join(t.TempDir(), "outside-tools"), work: t.TempDir()}
	e.checkFn = func(m outside.Manifest, v outside.Vars) []outside.CheckResult {
		out := make([]outside.CheckResult, len(m.Checks))
		for i := range m.Checks {
			out[i] = outside.CheckResult{OK: true}
		}
		return out
	}
	e.reg.OnChange(func(ids []string) {
		e.mu.Lock()
		e.changes = append(e.changes, ids)
		e.mu.Unlock()
	})
	e.reg.Live()
	e.mgr = e.newManager()

	oRC, oCO, oAH, oEA, oEW, oRP, oRCmd, oLP := runChecks, commandsOf, approvalHash, expandArgv, expandWord, runProtocol, runCommand, launchProc
	t.Cleanup(func() {
		runChecks, commandsOf, approvalHash, expandArgv, expandWord, runProtocol, runCommand, launchProc = oRC, oCO, oAH, oEA, oEW, oRP, oRCmd, oLP
	})
	runChecks = func(_ context.Context, m outside.Manifest, v outside.Vars) []outside.CheckResult {
		e.checks.Add(1)
		return e.checkFn(m, v)
	}
	commandsOf = func(m outside.Manifest, dir, adapter, data string) ([]string, []string, string) {
		sub := func(in []string) []string {
			var out []string
			for _, w := range in {
				out = append(out, strings.NewReplacer("{tool_dir}", dir, "{adapter_dir}", adapter, "{data_dir}", data).Replace(w))
			}
			return out
		}
		return sub(m.Run), sub(m.Launch), strings.ReplaceAll(m.Cwd, "{tool_dir}", dir)
	}
	approvalHash = func(m outside.Manifest, dir, adapter, data string) string {
		run, launch, cwd := commandsOf(m, dir, adapter, data)
		b, _ := json.Marshal([]any{run, launch, cwd, m.Env})
		sum := sha256.Sum256(b)
		return hex.EncodeToString(sum[:])
	}
	expandArgv = func(tpl []string, v outside.Vars) ([]string, error) {
		var out []string
		for _, w := range tpl {
			if w == "{inputs}" {
				out = append(out, v.Inputs...)
				continue
			}
			out = append(out, strings.NewReplacer("{tool_dir}", v.ToolDir, "{adapter_dir}", v.AdapterDir, "{data_dir}", v.DataDir).Replace(w))
		}
		return out, nil
	}
	expandWord = func(s string, v outside.Vars) (string, error) {
		return strings.ReplaceAll(s, "{tool_dir}", v.ToolDir), nil
	}
	runProtocol = func(_ context.Context, _ outside.Manifest, v outside.Vars, _ outside.Job) (outside.Result, error) {
		e.mu.Lock()
		defer e.mu.Unlock()
		e.protoVars = append(e.protoVars, v)
		return e.protoRes, e.runErr
	}
	runCommand = func(_ context.Context, _ outside.Manifest, v outside.Vars, _ outside.Job) error {
		e.mu.Lock()
		defer e.mu.Unlock()
		e.cmdVars = append(e.cmdVars, v)
		return e.runErr
	}
	launchProc = func(_ context.Context, s proc.LaunchSpec) (proc.Launched, error) {
		e.mu.Lock()
		defer e.mu.Unlock()
		e.launched = append(e.launched, s)
		return proc.Launched{}, nil
	}
	return e
}

func (e *testEnv) newManager() *Manager {
	return New(Deps{
		Registry:   e.reg,
		Root:       e.root,
		OpenFolder: func(p string) error { e.mu.Lock(); e.opened = append(e.opened, p); e.mu.Unlock(); return nil },
		NoteLaunch: func(p string) { e.mu.Lock(); e.noted = append(e.noted, p); e.mu.Unlock() },
	})
}

func (e *testEnv) changeCount() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return len(e.changes)
}

// baseManifest is a valid protocol tool taking .mp4 files.
func baseManifest(id string) outside.Manifest {
	min, max := 1.0, 8.0
	return outside.Manifest{
		V: 1, ID: id, Name: strings.ToUpper(id), Tagline: "A tool", Kind: outside.KindProtocol,
		Accepts:      outside.Accepts{Extensions: []string{".mp4", ".mkv"}, MaxInputs: 3},
		OutputSubdir: "Outside",
		Run:          []string{"{tool_dir}/run.exe"},
		Cwd:          "{tool_dir}",
		Options: []outside.Option{
			{ID: "workers", Label: "Videos at once", Type: outside.OptNumber, Default: json.RawMessage("2"), Min: &min, Max: &max, Primary: true},
			{ID: "label", Label: "Label", Type: outside.OptText, Default: json.RawMessage(`""`)},
			{ID: "mode", Label: "Mode", Type: outside.OptChoice, Default: json.RawMessage(`"a"`), Choices: [][2]string{{"a", "Alpha"}, {"b", "Beta"}}, Primary: true},
		},
		Produces: []core.StepProduct{
			{Role: "clip", Label: "Highlight clip", Kind: core.KindVideo, Exts: []string{".mp4"}, Many: true},
			{Role: "subtitles", Label: "Subtitles", Kind: core.KindDocument, Exts: []string{".srt"}},
		},
		Vars: []core.StepVar{{Name: "clips", Label: "Clips made", Type: core.ValueNumber}},
	}
}

func marshal(t *testing.T, m outside.Manifest) []byte {
	t.Helper()
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := outside.Parse(b); err != nil {
		t.Fatalf("test manifest invalid: %v", err)
	}
	return b
}

// toolFolder writes a folder holding the manifest and returns its path.
func (e *testEnv) toolFolder(name string, m outside.Manifest) string {
	e.t.Helper()
	dir := filepath.Join(e.work, name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		e.t.Fatal(err)
	}
	e.writeManifest(dir, m)
	return dir
}

func (e *testEnv) writeManifest(dir string, m outside.Manifest) {
	e.t.Helper()
	if err := os.WriteFile(filepath.Join(dir, outside.ManifestName), marshal(e.t, m), 0o644); err != nil {
		e.t.Fatal(err)
	}
}

// addTool adds a folder tool through the same path Settings uses.
func (e *testEnv) addTool(m outside.Manifest) (outside.ToolInfo, string) {
	e.t.Helper()
	dir := e.toolFolder(m.ID, m)
	c, err := e.mgr.Inspect(dir)
	if err != nil || c.Problem != "" {
		e.t.Fatalf("inspect: %v %q", err, c.Problem)
	}
	info, err := e.mgr.Add(AddRequest{Dir: dir, Source: c.Source, Hash: c.Hash})
	if err != nil {
		e.t.Fatalf("add: %v", err)
	}
	e.mgr.wait()
	return info, dir
}

func (e *testEnv) module(id string) *Module {
	e.t.Helper()
	m, ok := e.reg.Get(outside.ModuleID(id))
	if !ok {
		e.t.Fatalf("module %s isn't registered", id)
	}
	return m.(*Module)
}

func (e *testEnv) status(id string) string {
	d, ok := e.reg.Descriptor(outside.ModuleID(id))
	if !ok {
		return "(none)"
	}
	return d.Outside.Status
}

func (e *testEnv) job(inputs []string, options string) *core.JobContext {
	return core.NewJobContext(core.JobContext{
		ID: "j1", Inputs: inputs, Options: json.RawMessage(options),
		OutputDir: filepath.Join(e.work, "out"), TempDir: filepath.Join(e.work, "tmp"),
	}, core.JobHooks{})
}
