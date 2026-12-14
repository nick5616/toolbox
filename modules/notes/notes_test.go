package notes

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core"
	cn "toolbox/core/notes"
	"toolbox/core/store"
	"toolbox/core/trash"
)

type env struct {
	nb   *cn.Notebook
	lib  string
	reg  *core.Registry
	mod  Module
	make *MakeModule
	job  *JobModule
}

func newEnv(t *testing.T) *env {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	lib := t.TempDir()
	nb := cn.New(cn.Config{
		Root: func() string { return filepath.Join(lib, "Notes") }, Library: func() string { return lib },
		HistoryDir: filepath.Join(t.TempDir(), "h"), Store: db, Trash: &trash.Fake{},
	})
	t.Cleanup(func() { nb.Close(); db.Close() })
	reg := core.NewRegistry()
	if err := Register(reg, nb); err != nil {
		t.Fatal(err)
	}
	return &env{nb: nb, lib: lib, reg: reg, mod: Module{nb: nb}, make: &MakeModule{nb: nb}, job: &JobModule{nb: nb}}
}

// run executes a prepared step job on the job module and returns the finished job.
func (e *env) run(t *testing.T, sj core.StepJob) core.Job {
	t.Helper()
	raw, err := json.Marshal(sj.Options)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.job.Validate(sj.Inputs, raw); err != nil {
		t.Fatalf("validate: %v", err)
	}
	var result json.RawMessage
	jc := core.NewJobContext(core.JobContext{ID: "j1", ModuleID: JobModuleID, Inputs: sj.Inputs, Options: raw}, core.JobHooks{
		Result: func(r json.RawMessage) { result = r },
	})
	if err := e.job.Run(context.Background(), jc); err != nil {
		t.Fatalf("run: %v", err)
	}
	return core.Job{ID: "j1", ResultJSON: string(result)}
}

func TestDescriptorsAndStepTypes(t *testing.T) {
	e := newEnv(t)
	d := e.mod.Descriptor()
	if !d.JobLess || !d.Accepts.Any || d.Category != core.CategoryMind || d.Hidden {
		t.Errorf("descriptor = %+v", d)
	}
	for _, id := range []string{ModuleID, JobModuleID, MakeModuleID} {
		if _, ok := e.reg.Descriptor(id); !ok {
			t.Errorf("%s isn't registered", id)
		}
	}
	if jd := e.job.Descriptor(); !jd.Hidden || !jd.Quiet || jd.OutputSubdir != "" {
		t.Errorf("job module = %+v", jd)
	}
	if md := e.make.Descriptor(); !md.HiddenStep || !md.Hidden {
		t.Errorf("make module = %+v", md)
	}
	if err := e.mod.Validate(nil, nil); err == nil {
		t.Error("the tool must reject jobs")
	}
	for _, sp := range []core.StepProvider{e.mod, e.make} {
		st := sp.StepType()
		if st.ModuleID != JobModuleID || st.Name == "" || !st.Accepts.Any {
			t.Errorf("step type = %+v", st)
		}
		b, err := json.Marshal(sp.StepDefaults())
		if err != nil {
			t.Fatal(err)
		}
		info, err := sp.DescribeStep(b)
		if err != nil || info.Summary == "" || info.Templates == nil || info.Vars == nil {
			t.Errorf("describe = %+v, %v", info, err)
		}
	}
}

func TestAppendStepAddsLinksAndText(t *testing.T) {
	e := newEnv(t)
	loop := filepath.Join(e.lib, "Music", "loop.wav")
	os.MkdirAll(filepath.Dir(loop), 0o755)
	os.WriteFile(loop, []byte("RIFF"), 0o644)
	files := []core.RunFile{{Path: loop, Name: "loop.wav", Kind: core.KindAudio}}
	opts := `{"note":"Projects/{project}","text":"Rendered {name}.","linkFiles":true}`
	jobs, err := e.mod.PrepareStep(context.Background(), core.StepRequest{
		Options: json.RawMessage(opts),
		Item:    core.StepItem{Files: files, Vars: map[string]string{"project": "Synth"}},
	})
	if err != nil || len(jobs) != 1 {
		t.Fatalf("prepare = %v, %v", jobs, err)
	}
	job := e.run(t, jobs[0])
	res, err := e.mod.StepOutputs(job)
	if err != nil || len(res.Files) != 1 || res.Files[0].Path != loop || res.Vars["note_path"] != "Projects/Synth.md" || res.Vars["note_name"] != "Synth" {
		t.Fatalf("outputs = %+v, %v", res, err)
	}
	b, err := os.ReadFile(filepath.Join(e.lib, "Notes", "Projects", "Synth.md"))
	if err != nil {
		t.Fatal(err)
	}
	if got := string(b); !strings.Contains(got, "![[Music/loop.wav]]") || !strings.Contains(got, "Rendered loop.") {
		t.Errorf("note = %q", got)
	}
	// The input file is never touched.
	if b, _ := os.ReadFile(loop); string(b) != "RIFF" {
		t.Error("the input changed")
	}
}

func TestAppendStepToToday(t *testing.T) {
	e := newEnv(t)
	jobs, err := e.mod.PrepareStep(context.Background(), core.StepRequest{
		Options: json.RawMessage(`{"note":"today","text":"Done for the day","linkFiles":false}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	res, err := e.mod.StepOutputs(e.run(t, jobs[0]))
	if err != nil || !strings.HasPrefix(res.Vars["note_path"], "Daily/") {
		t.Fatalf("outputs = %+v, %v", res, err)
	}
}

func TestAppendStepProblems(t *testing.T) {
	e := newEnv(t)
	prep := func(opts string, files ...core.RunFile) error {
		_, err := e.mod.PrepareStep(context.Background(), core.StepRequest{Options: json.RawMessage(opts), Item: core.StepItem{Files: files}})
		return err
	}
	if err := prep(`{"note":"today","text":"","linkFiles":true}`); err == nil {
		t.Error("nothing to add accepted")
	}
	if err := prep(`{"note":"../outside","text":"x","linkFiles":false}`); err == nil {
		t.Error("a note outside Notes accepted")
	}
	if err := prep(`{"bogus":1}`); err == nil {
		t.Error("unknown option accepted")
	}
	info, _ := e.mod.DescribeStep(json.RawMessage(`{"note":"today","text":"","linkFiles":false}`))
	if len(info.Warnings) == 0 {
		t.Error("an empty step should warn")
	}
	if (Module{}).Descriptor().ID != ModuleID {
		t.Fatal("sanity")
	}
	if _, err := (Module{}).PrepareStep(context.Background(), core.StepRequest{}); err == nil {
		t.Error("a step without a Notebook must say so")
	}
}

func TestMakeStepCreatesNoteFromTemplate(t *testing.T) {
	e := newEnv(t)
	loop := filepath.Join(e.lib, "take.wav")
	os.WriteFile(loop, []byte("RIFF"), 0o644)
	jobs, err := e.make.PrepareStep(context.Background(), core.StepRequest{
		Options: json.RawMessage(`{"template":"session-recap","title":"Recap {name}","folder":"Sessions","body":"Notes: {extra}","linkFiles":true}`),
		Item:    core.StepItem{Files: []core.RunFile{{Path: loop, Name: "take.wav"}}, Vars: map[string]string{"extra": "went well"}},
	})
	if err != nil || len(jobs) != 1 {
		t.Fatalf("prepare = %v, %v", jobs, err)
	}
	res, err := e.make.StepOutputs(e.run(t, jobs[0]))
	if err != nil || len(res.Files) != 1 || res.Vars["note_path"] != "Sessions/Recap take.md" {
		t.Fatalf("outputs = %+v, %v", res, err)
	}
	f := res.Files[0]
	if f.Role != "note" || f.Kind != core.KindDocument || filepath.Base(f.Path) != "Recap take.md" {
		t.Errorf("file = %+v", f)
	}
	b, _ := os.ReadFile(f.Path)
	got := string(b)
	for _, want := range []string{"# Recap take", "#session", "![[take.wav]]", "Notes: went well"} {
		if !strings.Contains(got, want) {
			t.Errorf("note lacks %q:\n%s", want, got)
		}
	}
	// A second run never overwrites.
	res2, _ := e.make.StepOutputs(e.run(t, jobs[0]))
	if res2.Vars["note_path"] != "Sessions/Recap take 2.md" {
		t.Errorf("second note = %q", res2.Vars["note_path"])
	}
	if _, err := e.make.DescribeStep(json.RawMessage(`{"template":"nope"}`)); err == nil {
		t.Error("unknown template accepted")
	}
}

func TestSendToToday(t *testing.T) {
	e := newEnv(t)
	svc := NewService(e.nb, nil)
	doc, err := svc.SendToToday(nil, "Transcript of memo.m4a", "Hello world")
	if err != nil || !strings.Contains(doc.Content, "**Transcript of memo.m4a**") || !strings.HasSuffix(doc.Content, "Hello world\n") {
		t.Fatalf("send = %+v, %v", doc, err)
	}
	if _, err := svc.SendToToday(nil, "", ""); err == nil {
		t.Error("sending nothing must fail")
	}
	if p, err := svc.AbsPath(doc.Path); err != nil || !strings.HasSuffix(filepath.ToSlash(p), doc.Path) {
		t.Errorf("abs = %q, %v", p, err)
	}
}
