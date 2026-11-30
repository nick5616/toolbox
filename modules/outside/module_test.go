package outsidetool

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/outside"
)

func TestValidate(t *testing.T) {
	e := newEnv(t)
	e.addTool(baseManifest("alpha"))
	mod := e.module("alpha")
	tests := []struct {
		name    string
		inputs  []string
		options string
		want    string // "" = valid; else a substring of the message
	}{
		{"ok", []string{"a.mp4"}, ``, ""},
		{"upper case extension", []string{"A.MP4", "b.mkv"}, `{"workers":3}`, ""},
		{"wrong extension", []string{"a.txt"}, ``, `can't take ".txt"`},
		{"no files", nil, ``, "Add at least one file"},
		{"too many", []string{"1.mp4", "2.mp4", "3.mp4", "4.mp4"}, ``, "at most 3 files"},
		{"unknown option", []string{"a.mp4"}, `{"nope":1}`, `has no option "nope"`},
		{"option out of range", []string{"a.mp4"}, `{"workers":99}`, "at most 8"},
		{"bad choice", []string{"a.mp4"}, `{"mode":"z"}`, "can't be"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := mod.Validate(tc.inputs, []byte(tc.options))
			switch {
			case tc.want == "" && err != nil:
				t.Fatalf("unexpected error: %v", err)
			case tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)):
				t.Fatalf("error %v, want %q", err, tc.want)
			}
		})
	}
}

func TestValidateChecks(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	m.Checks = []outside.Check{{Exists: "{tool_dir}/x", Message: "ALPHA isn't set up", Hint: "Run setup.bat"}}
	ok := true
	e.checkFn = func(outside.Manifest, outside.Vars) []outside.CheckResult {
		if ok {
			return []outside.CheckResult{{OK: true}}
		}
		return []outside.CheckResult{{OK: false, Message: "ALPHA isn't set up", Hint: "Run setup.bat"}}
	}
	e.addTool(m)
	mod := e.module("alpha")
	n := e.checks.Load()
	if err := mod.Validate([]string{"a.mp4"}, nil); err != nil {
		t.Fatal(err)
	}
	if e.checks.Load() != n {
		t.Error("fresh check results should be reused")
	}
	// Stale results are checked again.
	ok = false
	e.mgr.now = func() time.Time { return time.Now().Add(2 * time.Minute) }
	err := mod.Validate([]string{"a.mp4"}, nil)
	ae := core.AsAppError(err)
	if ae == nil || ae.Code != core.CodeDependencyMissing || ae.Message != "ALPHA isn't set up" || ae.Hint != "Run setup.bat" {
		t.Fatalf("error %#v", err)
	}
	if e.checks.Load() != n+1 {
		t.Errorf("checks %d, want %d", e.checks.Load(), n+1)
	}
	if e.status("alpha") != core.OutsideNotSetUp {
		t.Errorf("status %q", e.status("alpha"))
	}
}

func TestValidateLaunchAndDisabled(t *testing.T) {
	e := newEnv(t)
	l := baseManifest("opener")
	l.Kind = outside.KindLaunch
	l.Run = nil
	l.Launch = []string{"{tool_dir}/app.exe"}
	l.Accepts = outside.Accepts{}
	e.addTool(l)
	mod := e.module("opener")
	if d := mod.Descriptor(); !d.JobLess || d.Outside.Kind != outside.KindLaunch {
		t.Errorf("descriptor %+v", d)
	}
	if err := mod.Validate(nil, nil); !errors.Is(err, core.ErrJobLess) && core.AsAppError(err).Message != core.ErrJobLess.Message {
		t.Errorf("validate: %v", err)
	}
	if err := mod.Run(context.Background(), e.job(nil, "")); err == nil {
		t.Error("run of a launch tool should fail")
	}
	if _, err := mod.PrepareStep(context.Background(), core.StepRequest{}); err == nil || core.IsCode(err, core.CodeWaiting) {
		t.Errorf("prepare: %v", err)
	}

	e.addTool(baseManifest("alpha"))
	a := e.module("alpha")
	if _, err := e.mgr.SetEnabled("alpha", false); err != nil {
		t.Fatal(err)
	}
	if err := a.Validate([]string{"a.mp4"}, nil); err == nil || !strings.Contains(err.Error(), "turned off") {
		t.Errorf("validate when disabled: %v", err)
	}
}

func TestRunPassesVars(t *testing.T) {
	e := newEnv(t)
	_, dir := e.addTool(baseManifest("alpha"))
	mod := e.module("alpha")
	job := e.job([]string{"a.mp4", "b.mp4"}, `{"workers":4,"mode":"b"}`)
	if err := mod.Run(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if len(e.protoVars) != 1 {
		t.Fatalf("runner called %d times", len(e.protoVars))
	}
	v := e.protoVars[0]
	if v.ToolDir != dir || v.AdapterDir != filepath.Join(e.root, "alpha", "adapter") || v.DataDir != filepath.Join(e.root, "alpha", "data") ||
		v.TempDir != job.TempDir || v.OutputDir != job.OutputDir || len(v.Inputs) != 2 || v.Inputs[1] != "b.mp4" {
		t.Errorf("vars %+v", v)
	}
	if v.Options["workers"] != 4.0 || v.Options["mode"] != "b" || v.Options["label"] != "" {
		t.Errorf("options %v", v.Options)
	}
	if st, err := os.Stat(v.DataDir); err != nil || !st.IsDir() {
		t.Errorf("data dir not created: %v", err)
	}
	// A runner error comes back unchanged.
	e.runErr = core.ValidationError("boom", nil)
	if err := mod.Run(context.Background(), job); err != e.runErr {
		t.Errorf("error %v", err)
	}
}

func TestRunCommandKindAndFailingCheck(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("cmd")
	m.Kind = outside.KindCommand
	m.Checks = []outside.Check{{Exists: "{tool_dir}/x", Message: "Missing", Hint: "Install it"}}
	e.addTool(m)
	mod := e.module("cmd")
	if err := mod.Run(context.Background(), e.job([]string{"a.mp4"}, "")); err != nil {
		t.Fatal(err)
	}
	if len(e.cmdVars) != 1 || len(e.protoVars) != 0 {
		t.Errorf("command runs %d, protocol runs %d", len(e.cmdVars), len(e.protoVars))
	}
	e.checkFn = func(outside.Manifest, outside.Vars) []outside.CheckResult {
		return []outside.CheckResult{{OK: false, Message: "Missing", Hint: "Install it"}}
	}
	e.mgr.now = func() time.Time { return time.Now().Add(time.Minute) }
	err := mod.Run(context.Background(), e.job([]string{"a.mp4"}, ""))
	if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeDependencyMissing || ae.Hint != "Install it" {
		t.Errorf("error %v", err)
	}
	if len(e.cmdVars) != 1 {
		t.Error("ran despite a failing check")
	}
}

func TestChaosCatalogEntryIsAModuleAndStep(t *testing.T) {
	e := newEnv(t)
	chaos := t.TempDir()
	for _, f := range []string{"desktop_app/workers/pipeline.py", "run_desktop_app.py"} {
		p := filepath.Join(chaos, filepath.FromSlash(f))
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		_ = os.WriteFile(p, []byte("#"), 0o644)
	}
	c, _ := e.mgr.Inspect(chaos)
	if c.Problem != "" || c.Source != "catalog:chaos" {
		t.Fatalf("%+v", c)
	}
	if _, err := e.mgr.Add(AddRequest{Dir: chaos, Source: c.Source, Hash: c.Hash}); err != nil {
		t.Fatal(err)
	}
	e.mgr.wait()
	mod := e.module("chaos")
	var _ core.Chainable = mod
	info, err := mod.DescribeStep(nil)
	if err != nil {
		t.Fatal(err)
	}
	if info.Summary != "Videos at once: 1" || len(info.Produces) != 3 || !info.Together || info.NoFiles {
		t.Errorf("%+v", info)
	}
	if d := mod.Descriptor(); d.ID != "ext-chaos" || d.Outside == nil || d.Outside.Tool != "chaos" || d.Category != core.CategoryMedia {
		t.Errorf("%+v", d)
	}
}
