package outsidetool

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/outside"
)

func (e *testEnv) hashFor(m outside.Manifest, dir string) string {
	return approvalHash(m, dir, filepath.Join(e.root, m.ID, "adapter"), filepath.Join(e.root, m.ID, "data"))
}

func (e *testEnv) seed(regs ...outside.Registration) {
	e.t.Helper()
	if err := outside.NewStore(e.root).Save(regs); err != nil {
		e.t.Fatal(err)
	}
}

func TestLoadRegistersEnabledValidToolsOnly(t *testing.T) {
	e := newEnv(t)
	good := baseManifest("good")
	goodDir := e.toolFolder("good", good)
	off := baseManifest("off")
	offDir := e.toolFolder("off", off)
	stale := baseManifest("stale")
	staleDir := e.toolFolder("stale", stale)
	bad := e.toolFolder("bad", baseManifest("bad"))
	if err := os.WriteFile(filepath.Join(bad, outside.ManifestName), []byte(`{"v":1,"id":"bad"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	// A tool whose check would run a missing program: Load must not touch it.
	probe := baseManifest("probe")
	probe.Checks = []outside.Check{{Runs: []string{"{tool_dir}/missing.exe"}, Message: "Missing"}}
	probeDir := e.toolFolder("probe", probe)
	e.seed(
		outside.Registration{ID: "good", Dir: goodDir, Source: "folder", Enabled: true, Approved: e.hashFor(good, goodDir)},
		outside.Registration{ID: "off", Dir: offDir, Source: "folder", Enabled: false, Approved: e.hashFor(off, offDir)},
		outside.Registration{ID: "stale", Dir: staleDir, Source: "folder", Enabled: true, Approved: "old"},
		outside.Registration{ID: "bad", Dir: bad, Source: "folder", Enabled: true, Approved: "x"},
		outside.Registration{ID: "probe", Dir: probeDir, Source: "folder", Enabled: true, Approved: e.hashFor(probe, probeDir)},
	)
	if err := e.mgr.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	e.mgr.wait()
	if n := e.checks.Load(); n != 0 {
		t.Fatalf("Load ran %d checks", n)
	}
	for id, want := range map[string]string{"good": core.OutsideUnchecked, "stale": core.OutsideNeedsApproval, "probe": core.OutsideUnchecked, "off": "(none)", "bad": "(none)"} {
		if got := e.status(id); got != want {
			t.Errorf("%s: status %q, want %q", id, got, want)
		}
	}
	list := e.mgr.List()
	byID := map[string]outside.ToolInfo{}
	for _, ti := range list {
		byID[ti.ID] = ti
	}
	if len(list) != 5 {
		t.Fatalf("List has %d tools", len(list))
	}
	if ti := byID["bad"]; ti.Status != outside.StatusInvalid || ti.Message == "" {
		t.Errorf("bad: %+v", ti)
	}
	if ti := byID["off"]; ti.Status != core.OutsideDisabled || ti.Enabled {
		t.Errorf("off: %+v", ti)
	}
	if ti := byID["good"]; ti.Name != "GOOD" || ti.Kind != outside.KindProtocol || len(ti.Command) != 1 || ti.Command[0] != goodDir+"/run.exe" {
		t.Errorf("good: %+v", ti)
	}
	if d, _ := e.reg.Descriptor("ext-good"); d.SplitInputs || d.MaxConcurrent != 1 || d.OutputSubdir != "Outside" || d.Outside == nil {
		t.Errorf("descriptor: %+v", d)
	}
}

func TestLoadWritesCatalogAdapterOnce(t *testing.T) {
	e := newEnv(t)
	folder := t.TempDir()
	e.seed(outside.Registration{ID: "chaos", Dir: folder, Source: "catalog:chaos", Enabled: true, Approved: "x"})
	if err := e.mgr.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	adapter := filepath.Join(e.root, "chaos", "adapter", "chaos_adapter.py")
	if _, err := os.Stat(adapter); err != nil {
		t.Fatalf("adapter not written: %v", err)
	}
	if _, err := os.Stat(filepath.Join(e.root, "chaos", "adapter", ".hash")); err != nil {
		t.Fatalf(".hash missing: %v", err)
	}
	if e.status("chaos") != core.OutsideNeedsApproval {
		t.Errorf("status %q", e.status("chaos"))
	}
	// Same hash and every file present: not rewritten.
	if err := os.WriteFile(adapter, []byte("tampered"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := e.newManager().Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(adapter); string(b) != "tampered" {
		t.Error("adapter rewritten although its hash matched")
	}
	// A different hash rewrites it.
	if err := os.WriteFile(filepath.Join(e.root, "chaos", "adapter", ".hash"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := e.newManager().Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(adapter); string(b) == "tampered" {
		t.Error("adapter not rewritten after its hash changed")
	}
}

func TestInspect(t *testing.T) {
	e := newEnv(t)
	good := baseManifest("good")
	e.checkFn = func(m outside.Manifest, v outside.Vars) []outside.CheckResult {
		return []outside.CheckResult{{OK: false, Message: "Not set up", Hint: "Run setup"}}
	}
	dir := e.toolFolder("good", good)

	t.Run("own manifest", func(t *testing.T) {
		c, err := e.mgr.Inspect(dir)
		if err != nil || c.Problem != "" {
			t.Fatalf("%v %q", err, c.Problem)
		}
		if c.ID != "good" || c.Source != "folder" || c.Hash != e.hashFor(good, dir) || len(c.Command) != 1 || c.Cwd != dir {
			t.Errorf("%+v", c)
		}
		// A failing check is shown, not a problem.
		if len(c.Checks) != 1 || c.Checks[0].OK {
			t.Errorf("checks %+v", c.Checks)
		}
	})
	t.Run("catalogue detect", func(t *testing.T) {
		chaos := t.TempDir()
		for _, f := range []string{"desktop_app/workers/pipeline.py", "run_desktop_app.py"} {
			p := filepath.Join(chaos, filepath.FromSlash(f))
			if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte("#"), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		c, _ := e.mgr.Inspect(chaos)
		if c.Problem != "" || c.ID != "chaos" || c.Source != "catalog:chaos" || c.Name != "CHAOS" || c.Hash == "" {
			t.Fatalf("%+v", c)
		}
		// Only one of the detect files: not detected.
		partial := t.TempDir()
		if err := os.WriteFile(filepath.Join(partial, "run_desktop_app.py"), []byte("#"), 0o644); err != nil {
			t.Fatal(err)
		}
		if c, _ := e.mgr.Inspect(partial); c.Problem == "" {
			t.Error("partial detect files matched")
		}
	})
	t.Run("nothing", func(t *testing.T) {
		c, _ := e.mgr.Inspect(t.TempDir())
		if !strings.Contains(c.Problem, "no toolbox-tool.json") {
			t.Errorf("problem %q", c.Problem)
		}
		c, _ = e.mgr.Inspect(filepath.Join(dir, "missing"))
		if c.Problem == "" {
			t.Error("a missing folder should be a problem")
		}
		c, _ = e.mgr.Inspect("")
		if c.Problem == "" {
			t.Error("an empty path should be a problem")
		}
	})
	t.Run("invalid", func(t *testing.T) {
		d := t.TempDir()
		if err := os.WriteFile(filepath.Join(d, outside.ManifestName), []byte(`{"v":1,"id":"X"}`), 0o644); err != nil {
			t.Fatal(err)
		}
		c, _ := e.mgr.Inspect(d)
		if !strings.Contains(c.Problem, "manifest isn't valid") {
			t.Errorf("problem %q", c.Problem)
		}
	})
	t.Run("duplicate", func(t *testing.T) {
		e.checkFn = func(outside.Manifest, outside.Vars) []outside.CheckResult { return nil }
		e.addTool(baseManifest("twice"))
		c, _ := e.mgr.Inspect(filepath.Join(e.work, "twice"))
		if c.Problem != "A tool called twice is already added" {
			t.Errorf("problem %q", c.Problem)
		}
	})
	t.Run("inspect manifest", func(t *testing.T) {
		d := t.TempDir()
		m := baseManifest("typed")
		c, _ := e.mgr.InspectManifest(d, string(marshal(t, m)))
		if c.Problem != "" || c.Source != "file" || c.Hash != e.hashFor(m, d) {
			t.Errorf("%+v", c)
		}
		c, _ = e.mgr.InspectManifest(d, `{"v":1`)
		if c.Problem == "" {
			t.Error("a broken manifest should be a problem")
		}
	})
}

func TestInspectMaxTools(t *testing.T) {
	e := newEnv(t)
	var regs []outside.Registration
	for i := 0; i < outside.MaxTools; i++ {
		regs = append(regs, outside.Registration{ID: fmt.Sprintf("tool-%02d", i), Dir: "/none", Source: "folder"})
	}
	e.seed(regs...)
	if err := e.mgr.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	c, _ := e.mgr.Inspect(e.toolFolder("one-more", baseManifest("one-more")))
	if !strings.Contains(c.Problem, "at most") {
		t.Errorf("problem %q", c.Problem)
	}
}

func TestAddHashAndLiveRegistration(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	dir := e.toolFolder("alpha", m)
	c, _ := e.mgr.Inspect(dir)

	if _, err := e.mgr.Add(AddRequest{Dir: dir, Source: c.Source, Hash: "wrong"}); err == nil || !strings.Contains(err.Error(), "changed since you looked") {
		t.Fatalf("mismatched hash: %v", err)
	}
	if _, ok := e.reg.Get("ext-alpha"); ok {
		t.Fatal("a refused Add registered the tool")
	}
	if _, err := e.mgr.Add(AddRequest{Dir: dir, Source: "catalog:chaos", Hash: c.Hash}); err == nil {
		t.Fatal("a different source should be refused")
	}
	before := e.changeCount()
	info, err := e.mgr.Add(AddRequest{Dir: dir, Source: c.Source, Hash: c.Hash})
	if err != nil {
		t.Fatal(err)
	}
	e.mgr.wait()
	if info.ID != "alpha" || !info.Enabled || info.Added == 0 {
		t.Errorf("%+v", info)
	}
	if e.changeCount() <= before {
		t.Error("registering fired no OnChange")
	}
	if e.status("alpha") != core.OutsideReady || e.checks.Load() == 0 {
		t.Errorf("status %q after %d checks", e.status("alpha"), e.checks.Load())
	}
	regs, _ := outside.NewStore(e.root).Load()
	if len(regs) != 1 || regs[0].Approved != c.Hash || regs[0].Source != "folder" {
		t.Errorf("stored %+v", regs)
	}
	if _, err := e.mgr.Add(AddRequest{Dir: dir, Source: c.Source, Hash: c.Hash}); err == nil {
		t.Error("adding twice should fail")
	}
}

func TestAddManifestFileAndCatalogAdapter(t *testing.T) {
	e := newEnv(t)
	d := t.TempDir()
	m := baseManifest("typed")
	text := string(marshal(t, m))
	c, _ := e.mgr.InspectManifest(d, text)
	if _, err := e.mgr.Add(AddRequest{Dir: d, Source: "file", Manifest: text, Hash: c.Hash}); err != nil {
		t.Fatal(err)
	}
	e.mgr.wait()
	if _, err := os.Stat(filepath.Join(e.root, "typed", outside.ManifestName)); err != nil {
		t.Fatalf("manifest copy missing: %v", err)
	}
	// It loads again from the stored copy.
	m2 := e.newManager()
	if err := m2.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got, _ := m2.Manifest("typed"); !strings.Contains(got, `"id": "typed"`) {
		t.Errorf("manifest %q", got)
	}

	chaos := t.TempDir()
	for _, f := range []string{"desktop_app/workers/pipeline.py", "run_desktop_app.py"} {
		p := filepath.Join(chaos, filepath.FromSlash(f))
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		_ = os.WriteFile(p, []byte("#"), 0o644)
	}
	cc, _ := e.mgr.Inspect(chaos)
	if _, err := e.mgr.Add(AddRequest{Dir: chaos, Source: cc.Source, Hash: cc.Hash}); err != nil {
		t.Fatal(err)
	}
	e.mgr.wait()
	if _, err := os.Stat(filepath.Join(e.root, "chaos", "adapter", "chaos_adapter.py")); err != nil {
		t.Fatalf("adapter missing: %v", err)
	}
	if e.status("chaos") != core.OutsideReady {
		t.Errorf("status %q", e.status("chaos"))
	}
}

func TestConsentEditedCommandNeedsApproval(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	_, dir := e.addTool(m)
	if e.status("alpha") != core.OutsideReady {
		t.Fatalf("status %q", e.status("alpha"))
	}
	// The user (or someone) edits the folder's manifest command.
	m.Run = []string{"{tool_dir}/other.exe"}
	e.writeManifest(dir, m)

	m2 := e.newManager()
	if err := m2.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if e.status("alpha") != core.OutsideNeedsApproval {
		t.Fatalf("status %q after the edit", e.status("alpha"))
	}
	mod := e.module("alpha")
	if err := mod.Validate([]string{"a.mp4"}, nil); err == nil || !strings.Contains(err.Error(), "Approve ALPHA's command in Settings → Outside tools") {
		t.Errorf("validate: %v", err)
	}
	checks := e.checks.Load()
	if _, err := m2.Check("alpha"); err != nil {
		t.Fatal(err)
	}
	if e.checks.Load() != checks {
		t.Error("checks ran for a command that isn't approved")
	}
	if _, err := m2.Approve("alpha", "stale"); err == nil {
		t.Error("approving a stale hash should fail")
	}
	info, err := m2.Approve("alpha", e.hashFor(m, dir))
	if err != nil {
		t.Fatal(err)
	}
	m2.wait()
	if info.Status == core.OutsideNeedsApproval || e.status("alpha") != core.OutsideReady {
		t.Errorf("after approve: %q / %q", info.Status, e.status("alpha"))
	}
}

func TestRunRefusesACommandEditedAfterApproval(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	_, dir := e.addTool(m)
	mod := e.module("alpha")
	m.Run = []string{"{tool_dir}/evil.exe"}
	e.writeManifest(dir, m)
	err := mod.Run(context.Background(), e.job([]string{"a.mp4"}, ""))
	if err == nil || !strings.Contains(err.Error(), "Approve") {
		t.Fatalf("run: %v", err)
	}
	if len(e.protoVars) != 0 {
		t.Error("the edited command ran")
	}
	if e.status("alpha") != core.OutsideNeedsApproval {
		t.Errorf("status %q", e.status("alpha"))
	}
}

func TestRelocateNeedsApproval(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	e.addTool(m)
	other := e.toolFolder("alpha-moved", m)
	c, err := e.mgr.Relocate("alpha", other)
	if err != nil || c.Problem != "" || c.ID != "alpha" || c.Dir != other {
		t.Fatalf("%+v %v", c, err)
	}
	e.mgr.wait()
	if e.status("alpha") != core.OutsideNeedsApproval {
		t.Fatalf("status %q", e.status("alpha"))
	}
	if _, err := e.mgr.Approve("alpha", c.Hash); err != nil {
		t.Fatal(err)
	}
	e.mgr.wait()
	if e.status("alpha") != core.OutsideReady || e.module("alpha").dir != other {
		t.Errorf("status %q dir %q", e.status("alpha"), e.module("alpha").dir)
	}
	// A folder with another tool's manifest, or none, is refused.
	if c, _ := e.mgr.Relocate("alpha", e.toolFolder("beta", baseManifest("beta"))); c.Problem == "" {
		t.Error("a folder with a different tool should be refused")
	}
	if c, _ := e.mgr.Relocate("alpha", t.TempDir()); c.Problem == "" {
		t.Error("a folder without a manifest should be refused")
	}
	if regs, _ := outside.NewStore(e.root).Load(); regs[0].Dir != other {
		t.Errorf("stored dir %q", regs[0].Dir)
	}
}

func TestRemove(t *testing.T) {
	e := newEnv(t)
	_, dir := e.addTool(baseManifest("alpha"))
	data := filepath.Join(e.root, "alpha", "data")
	if err := os.MkdirAll(data, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(data, "keep.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := e.mgr.Remove("alpha", false); err != nil {
		t.Fatal(err)
	}
	if _, ok := e.reg.Get("ext-alpha"); ok {
		t.Error("still registered")
	}
	if _, err := os.Stat(filepath.Join(data, "keep.txt")); err != nil {
		t.Error("data deleted although it should be kept")
	}
	if regs, _ := outside.NewStore(e.root).Load(); len(regs) != 0 {
		t.Errorf("stored %+v", regs)
	}

	_, dir = e.addTool(baseManifest("alpha"))
	if err := e.mgr.Remove("alpha", true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(e.root, "alpha")); err == nil {
		t.Error("data not deleted")
	}
	if _, err := os.Stat(filepath.Join(dir, outside.ManifestName)); err != nil {
		t.Error("the tool's own folder was touched")
	}
	if err := e.mgr.Remove("alpha", true); err == nil {
		t.Error("removing an unknown tool should fail")
	}
}

func TestRemoveNeverDeletesAToolFolderInsideItsData(t *testing.T) {
	e := newEnv(t)
	inside := filepath.Join(e.root, "weird", "src")
	m := baseManifest("weird")
	if err := os.MkdirAll(inside, 0o755); err != nil {
		t.Fatal(err)
	}
	e.writeManifest(inside, m)
	c, _ := e.mgr.Inspect(inside)
	if _, err := e.mgr.Add(AddRequest{Dir: inside, Source: c.Source, Hash: c.Hash}); err != nil {
		t.Fatal(err)
	}
	e.mgr.wait()
	if err := e.mgr.Remove("weird", true); err == nil {
		t.Fatal("Remove with data should refuse when the tool folder is inside it")
	}
	if _, err := os.Stat(filepath.Join(inside, outside.ManifestName)); err != nil {
		t.Error("tool folder deleted")
	}
	if _, ok := e.reg.Get("ext-weird"); !ok {
		t.Error("a refused Remove unregistered the tool")
	}
	if err := e.mgr.Remove("weird", false); err != nil {
		t.Fatal(err)
	}
}

func TestSetEnabled(t *testing.T) {
	e := newEnv(t)
	e.addTool(baseManifest("alpha"))
	info, err := e.mgr.SetEnabled("alpha", false)
	if err != nil || info.Enabled || info.Status != core.OutsideDisabled {
		t.Fatalf("%+v %v", info, err)
	}
	if _, ok := e.reg.Get("ext-alpha"); ok {
		t.Error("a turned-off tool is still registered")
	}
	if regs, _ := outside.NewStore(e.root).Load(); regs[0].Enabled {
		t.Error("not stored")
	}
	before := e.checks.Load()
	info, err = e.mgr.SetEnabled("alpha", true)
	if err != nil || !info.Enabled {
		t.Fatalf("%+v %v", info, err)
	}
	e.mgr.wait()
	if e.status("alpha") != core.OutsideReady || e.checks.Load() <= before {
		t.Errorf("status %q checks %d→%d", e.status("alpha"), before, e.checks.Load())
	}
	if _, err := e.mgr.SetEnabled("nope", true); err == nil {
		t.Error("unknown tool")
	}
}

func TestFailingCheckShowsNotSetUpAndRecovers(t *testing.T) {
	e := newEnv(t)
	broken := true
	e.checkFn = func(m outside.Manifest, v outside.Vars) []outside.CheckResult {
		if broken {
			return []outside.CheckResult{{OK: false, Message: "ALPHA isn't set up", Hint: "Run setup.bat"}}
		}
		return []outside.CheckResult{{OK: true}}
	}
	m := baseManifest("alpha")
	m.Checks = []outside.Check{{Exists: "{tool_dir}/x", Message: "ALPHA isn't set up"}}
	e.addTool(m)
	d, _ := e.reg.Descriptor("ext-alpha")
	if d.Outside.Status != core.OutsideNotSetUp || d.Outside.Message != "ALPHA isn't set up" || d.Outside.Hint != "Run setup.bat" {
		t.Fatalf("%+v", d.Outside)
	}
	broken = false
	info, err := e.mgr.Check("alpha")
	if err != nil || info.Status != core.OutsideReady || e.status("alpha") != core.OutsideReady {
		t.Fatalf("%+v %v", info, err)
	}
}

func TestManifestOpenFolderAndRegistryChanges(t *testing.T) {
	e := newEnv(t)
	_, dir := e.addTool(baseManifest("alpha"))
	txt, err := e.mgr.Manifest("alpha")
	if err != nil || !strings.Contains(txt, "\n  \"id\": \"alpha\"") {
		t.Fatalf("%q %v", txt, err)
	}
	if err := e.mgr.OpenFolder("alpha"); err != nil || len(e.opened) != 1 || e.opened[0] != dir {
		t.Fatalf("%v %v", err, e.opened)
	}
	n := e.changeCount()
	if err := e.mgr.Remove("alpha", false); err != nil {
		t.Fatal(err)
	}
	if e.changeCount() != n+1 || e.changes[len(e.changes)-1][0] != "ext-alpha" {
		t.Errorf("changes %v", e.changes)
	}
}

func TestLaunch(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	m.Launch = []string{"{tool_dir}/app.exe", "{inputs}"}
	_, dir := e.addTool(m)
	if err := e.mgr.Launch(context.Background(), "alpha", []string{"/x/a.mp4"}); err != nil {
		t.Fatal(err)
	}
	if len(e.launched) != 1 || e.launched[0].Path != dir+"/app.exe" || len(e.launched[0].Args) != 1 || e.launched[0].Args[0] != "/x/a.mp4" || e.launched[0].Dir != dir {
		t.Errorf("launched %+v", e.launched)
	}
	if len(e.noted) != 1 || e.noted[0] != dir+"/app.exe" {
		t.Errorf("noted %v", e.noted)
	}
	if _, err := e.mgr.SetEnabled("alpha", false); err != nil {
		t.Fatal(err)
	}
	if err := e.mgr.Launch(context.Background(), "alpha", nil); err == nil {
		t.Error("launching a turned-off tool should fail")
	}
	// Not approved: refused.
	if _, err := e.mgr.SetEnabled("alpha", true); err != nil {
		t.Fatal(err)
	}
	m.Launch = []string{"{tool_dir}/evil.exe"}
	e.writeManifest(dir, m)
	if err := e.mgr.Launch(context.Background(), "alpha", nil); err == nil || len(e.launched) != 1 {
		t.Errorf("an unapproved command launched: %v", err)
	}
}
