package outsidetool

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/outside"
)

func files(paths ...string) []core.RunFile {
	var out []core.RunFile
	for _, p := range paths {
		out = append(out, core.RunFile{Path: p})
	}
	return out
}

func TestDescribeStep(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	m.Options = append(m.Options,
		outside.Option{ID: "title", Label: "Title", Type: outside.OptText},
		outside.Option{ID: "folder", Label: "Folder", Type: outside.OptFolder},
		outside.Option{ID: "fast", Label: "Fast", Type: outside.OptBool, Primary: true, Default: json.RawMessage("true")},
	)
	e.addTool(m)
	mod := e.module("alpha")
	var _ core.Chainable = mod

	defaults, _ := json.Marshal(mod.StepDefaults())
	if string(defaults) != `{"fast":true,"folder":"","label":"","mode":"a","title":"","workers":2}` {
		t.Errorf("defaults %s", defaults)
	}
	info, err := mod.DescribeStep(defaults)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(info.Accepts.Extensions, []string{".mp4", ".mkv"}) {
		t.Errorf("accepts %v", info.Accepts)
	}
	if !reflect.DeepEqual(info.Templates, []string{"/label", "/title", "/folder"}) {
		t.Errorf("templates %v", info.Templates)
	}
	if info.Summary != "Videos at once: 2 · Mode: Alpha · Fast: on" {
		t.Errorf("summary %q", info.Summary)
	}
	if len(info.Produces) != 2 || info.Produces[0].Role != "clip" || info.NoFiles || !info.Together {
		t.Errorf("%+v", info)
	}
	names := []string{}
	for _, v := range info.Vars {
		names = append(names, v.Name)
	}
	if !reflect.DeepEqual(names, []string{"clips", "summary"}) {
		t.Errorf("vars %v", names)
	}
	if _, err := mod.DescribeStep(json.RawMessage(`{"workers":0}`)); err == nil {
		t.Error("bad options should be refused")
	}
	if got, err := mod.DescribeStep(nil); err != nil || got.Summary == "" {
		t.Errorf("empty options: %v", err)
	}
}

func TestPrepareStepGrouping(t *testing.T) {
	e := newEnv(t)
	perFile := baseManifest("each")
	perFile.Accepts.PerFile = true
	e.addTool(perFile)
	e.addTool(baseManifest("together"))
	noFiles := baseManifest("nofiles")
	noFiles.Accepts = outside.Accepts{}
	e.addTool(noFiles)
	ctx := context.Background()
	item := core.StepItem{Files: files("a.mp4", "b.mkv")}

	jobs, err := e.module("each").PrepareStep(ctx, core.StepRequest{Item: item, Options: json.RawMessage(`{"workers":3}`)})
	if err != nil || len(jobs) != 2 || !reflect.DeepEqual(jobs[0].Inputs, []string{"a.mp4"}) || !reflect.DeepEqual(jobs[1].Inputs, []string{"b.mkv"}) {
		t.Fatalf("per file: %+v %v", jobs, err)
	}
	if o := jobs[0].Options.(map[string]any); o["workers"] != 3.0 {
		t.Errorf("options %v", o)
	}

	jobs, err = e.module("together").PrepareStep(ctx, core.StepRequest{Item: item})
	if err != nil || len(jobs) != 1 || !reflect.DeepEqual(jobs[0].Inputs, []string{"a.mp4", "b.mkv"}) {
		t.Fatalf("together: %+v %v", jobs, err)
	}
	if _, err := e.module("together").PrepareStep(ctx, core.StepRequest{Item: core.StepItem{Files: files("1.mp4", "2.mp4", "3.mp4", "4.mp4")}}); err == nil {
		t.Error("more files than maxInputs should be refused")
	}
	if _, err := e.module("together").PrepareStep(ctx, core.StepRequest{Item: core.StepItem{}}); err == nil {
		t.Error("no files should be refused")
	}

	jobs, err = e.module("nofiles").PrepareStep(ctx, core.StepRequest{Item: item})
	if err != nil || len(jobs) != 1 || len(jobs[0].Inputs) != 0 {
		t.Fatalf("no files: %+v %v", jobs, err)
	}
}

func TestPrepareStepExpandsVarsInTextOptions(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	m.Accepts.PerFile = true
	e.addTool(m)
	mod := e.module("alpha")
	req := core.StepRequest{
		Options: json.RawMessage(`{"label":"{name} ({game}) {role}"}`),
		Item: core.StepItem{
			Files: []core.RunFile{{Path: "/x/Match 1.mp4", Name: "Match 1.mp4", RoleLabel: "Raw"}, {Path: "/x/Match 2.mkv", Name: "Match 2.mkv"}},
			Vars:  map[string]string{"game": "cs2"},
		},
	}
	jobs, err := mod.PrepareStep(context.Background(), req)
	if err != nil || len(jobs) != 2 {
		t.Fatalf("%+v %v", jobs, err)
	}
	if got := jobs[0].Options.(map[string]any)["label"]; got != "Match 1 (cs2) Raw" {
		t.Errorf("label %q", got)
	}
	if got := jobs[1].Options.(map[string]any)["label"]; got != "Match 2 (cs2) " {
		t.Errorf("label %q", got)
	}
	req.Options = json.RawMessage(`{"label":"{unknown}"}`)
	if _, err := mod.PrepareStep(context.Background(), req); err == nil || !strings.Contains(err.Error(), "{unknown}") {
		t.Errorf("missing variable: %v", err)
	}
}

func TestPrepareStepWaits(t *testing.T) {
	e := newEnv(t)
	m := baseManifest("alpha")
	m.Checks = []outside.Check{{Exists: "{tool_dir}/x", Message: "ALPHA isn't set up", Hint: "Run setup.bat"}}
	_, dir := e.addTool(m)
	mod := e.module("alpha")
	req := core.StepRequest{Item: core.StepItem{Files: files("a.mp4")}}

	e.checkFn = func(outside.Manifest, outside.Vars) []outside.CheckResult {
		return []outside.CheckResult{{OK: false, Message: "ALPHA isn't set up", Hint: "Run setup.bat"}}
	}
	e.mgr.now = func() time.Time { return time.Now().Add(5 * time.Minute) }
	_, err := mod.PrepareStep(context.Background(), req)
	ae := core.AsAppError(err)
	if ae == nil || ae.Code != core.CodeWaiting || ae.ForYou || ae.Message != "ALPHA isn't set up" || ae.Hint != "Run setup.bat" {
		t.Fatalf("failing check: %#v", err)
	}

	// Edit the command: it waits for the person to approve.
	m.Run = []string{"{tool_dir}/changed.exe"}
	e.writeManifest(dir, m)
	if _, err := e.mgr.Check("alpha"); err != nil {
		t.Fatal(err)
	}
	_, err = e.module("alpha").PrepareStep(context.Background(), req)
	ae = core.AsAppError(err)
	if ae == nil || ae.Code != core.CodeWaiting || !ae.ForYou || ae.Message != "Approve ALPHA's command in Settings" || ae.Hint != "Settings → Outside tools" {
		t.Fatalf("needs approval: %#v", err)
	}
}

func TestStepOutputs(t *testing.T) {
	e := newEnv(t)
	e.addTool(baseManifest("alpha"))
	mod := e.module("alpha")
	job := core.Job{
		ResultJSON: `{"summary":"Made 3 clips","vars":{"clips":"3","undeclared":"x"},"outputs":[{"path":"/o/sub.srt","role":"subtitles"},{"path":"/o/Odd.Mp4","role":"clip"}]}`,
		Outputs: []core.Output{
			{ID: "o1", Path: "/o/Clip 1.mp4", Name: "Clip 1.mp4", Kind: core.KindVideo},
			{ID: "o2", Path: "/o/sub.srt", Name: "sub.srt", Kind: core.KindOther},
			{ID: "o3", Path: "/o/Odd.Mp4", Name: "Odd.Mp4"},
			{ID: "o4", Path: "/o/notes.dat", Name: "notes.dat", Kind: core.KindOther},
		},
	}
	res, err := mod.StepOutputs(job)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(res.Vars, map[string]string{"clips": "3", "summary": "Made 3 clips"}) {
		t.Errorf("vars %v", res.Vars)
	}
	if len(res.Files) != 4 {
		t.Fatalf("files %+v", res.Files)
	}
	want := []core.RunFile{
		{Path: "/o/Clip 1.mp4", Name: "Clip 1.mp4", Kind: core.KindVideo, Role: "clip", RoleLabel: "Highlight clip", OutputID: "o1"}, // by extension
		{Path: "/o/sub.srt", Name: "sub.srt", Kind: core.KindDocument, Role: "subtitles", RoleLabel: "Subtitles", OutputID: "o2"},    // recorded role
		{Path: "/o/Odd.Mp4", Name: "Odd.Mp4", Kind: core.KindVideo, Role: "clip", RoleLabel: "Highlight clip", OutputID: "o3"},
		{Path: "/o/notes.dat", Name: "notes.dat", Kind: core.KindOther, Role: "", RoleLabel: "", OutputID: "o4"},
	}
	for i := range want {
		if res.Files[i] != want[i] {
			t.Errorf("file %d: %+v, want %+v", i, res.Files[i], want[i])
		}
	}
	// No result at all: files by extension, an empty summary.
	res, err = mod.StepOutputs(core.Job{Outputs: job.Outputs[:1]})
	if err != nil || res.Files[0].Role != "clip" || res.Vars["summary"] != "" {
		t.Errorf("%+v %v", res, err)
	}
	if _, err := mod.StepOutputs(core.Job{ResultJSON: "{"}); err == nil {
		t.Error("a broken result should be an error")
	}
}
