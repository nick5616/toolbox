package foundry

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/foundry"
	"toolbox/core/foundry/agent"
)

// fakeFactory implements only what the steps call.
type fakeFactory struct {
	foundry.Factory
	mu       sync.Mutex
	projects []foundry.Project
	items    map[string]*foundry.Item
	order    []string
	runs     map[string][]foundry.RunRecord
	term     map[string]string
	added    int
	deployed [][]string
	onDeploy func(f *fakeFactory, ids []string)
}

func newFake() *fakeFactory {
	return &fakeFactory{
		projects: []foundry.Project{{ID: "p1", Name: "wizard-wars", Armed: true, DeployCmd: []string{"deploy"}}},
		items:    map[string]*foundry.Item{}, runs: map[string][]foundry.RunRecord{}, term: map[string]string{},
	}
}

func (f *fakeFactory) Projects(context.Context) ([]foundry.Project, error) { return f.projects, nil }

func (f *fakeFactory) AddItems(_ context.Context, in []foundry.NewItem) ([]foundry.Item, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []foundry.Item
	for _, n := range in {
		f.added++
		id := fmt.Sprintf("F-%d", f.added)
		title, _, _ := strings.Cut(n.Request, "\n")
		it := &foundry.Item{ID: id, ProjectID: n.ProjectID, Request: n.Request, Title: title, Quick: n.Quick, Stage: foundry.StageQueued}
		f.items[id] = it
		f.order = append(f.order, id)
		out = append(out, *it)
	}
	return out, nil
}

func (f *fakeFactory) Items(_ context.Context, fl foundry.ItemFilter) ([]foundry.Item, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []foundry.Item
	for _, id := range f.order {
		it := *f.items[id]
		if fl.ProjectID != "" && it.ProjectID != fl.ProjectID {
			continue
		}
		if len(fl.Stages) > 0 {
			ok := false
			for _, s := range fl.Stages {
				ok = ok || s == it.Stage
			}
			if !ok {
				continue
			}
		}
		out = append(out, it)
	}
	return out, nil
}

func (f *fakeFactory) Item(_ context.Context, id string) (foundry.Item, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	it, ok := f.items[id]
	if !ok {
		return foundry.Item{}, fmt.Errorf("no %s", id)
	}
	return *it, nil
}

func (f *fakeFactory) setStage(id string, s foundry.Stage) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.items[id].Stage = s
}

func (f *fakeFactory) Deploy(_ context.Context, ids []string, _ bool) error {
	f.mu.Lock()
	f.deployed = append(f.deployed, ids)
	cb := f.onDeploy
	f.mu.Unlock()
	if cb != nil {
		cb(f, ids)
	}
	return nil
}

func (f *fakeFactory) Runs(_ context.Context, id string) ([]foundry.RunRecord, error) {
	return f.runs[id], nil
}

func (f *fakeFactory) TermBacklog(runID string, _ int64) (foundry.TermBacklog, error) {
	return foundry.TermBacklog{RunID: runID, Data: base64.StdEncoding.EncodeToString([]byte(f.term[runID]))}, nil
}

// ── helpers ──

func opts(t *testing.T, o JobOptions) json.RawMessage {
	t.Helper()
	b, err := json.Marshal(o)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func writeFile(t *testing.T, name, text string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func req(o json.RawMessage, files ...string) core.StepRequest {
	rf := make([]core.RunFile, len(files))
	for i, p := range files {
		rf[i] = core.RunFile{Path: p, Name: filepath.Base(p)}
	}
	return core.StepRequest{RunID: "run1", StepID: "q", Options: o, Item: core.StepItem{Files: rf, Vars: map[string]string{"who": "Ada"}}}
}

func queueModule(f foundry.Factory) *Module { return &Module{f: f} }

// ── splitting ──

func TestSplitRequests(t *testing.T) {
	list := "# Ideas\n\nsome intro\n\n- Add a dark mode\n  with a toggle in settings\n\n  and remember it\n- [ ] Fix the crash on save\n- [x] Already done\n* Third\n```\n- not an item\n```\n1. Numbered one\n2) Numbered two\nTrailing text ends the list\n- After\n"
	tests := []struct {
		name string
		text string
		mode Split
		want []string
	}{
		{"file", "  Add dark mode\n\nplease  \n", SplitFile, []string{"Add dark mode\n\nplease"}},
		{"file empty", " \n ", SplitFile, []string{}},
		{"file crlf", "a\r\nb", SplitFile, []string{"a\nb"}},
		{"list", list, SplitList, []string{
			"Add a dark mode\nwith a toggle in settings\n\nand remember it",
			"Fix the crash on save",
			"Third",
			"Numbered one",
			"Numbered two",
			"After",
		}},
		{"paragraphs", "# Title\n\nFirst thing\nstill first\n\nSecond thing\n\n\n", SplitList, []string{"First thing\nstill first", "Second thing"}},
		{"nothing", "# Only a heading", SplitList, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := splitRequests(tc.text, tc.mode)
			if len(got) == 0 && len(tc.want) == 0 {
				return
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Errorf("got %q\nwant %q", got, tc.want)
			}
		})
	}
}

func TestMarkerRoundTrip(t *testing.T) {
	key := cellKey("run1", "q", 2)
	r := withMarker("Do it", key, 7)
	if n, ok := markerOrder(r, key); !ok || n != 7 {
		t.Fatalf("got %d %v from %q", n, ok, r)
	}
	if _, ok := markerOrder(r, cellKey("run1", "q", 3)); ok {
		t.Error("another cell's key matched")
	}
	if _, ok := markerOrder("Do it", key); ok {
		t.Error("no marker should not match")
	}
}

// ── Queue features ──

func TestQueueDescribe(t *testing.T) {
	m := queueModule(newFake())
	o := DefaultOptions()
	if _, err := m.DescribeStep(opts(t, o)); !core.IsCode(err, core.CodeValidation) {
		t.Fatalf("a missing project must be a validation error, got %v", err)
	}
	o.Project = "nope"
	if _, err := m.DescribeStep(opts(t, o)); !core.IsCode(err, core.CodeValidation) {
		t.Fatalf("an unknown project must be a validation error, got %v", err)
	}
	o.Project, o.WaitUntil = "p1", WaitReady
	info, err := m.DescribeStep(opts(t, o))
	if err != nil {
		t.Fatal(err)
	}
	if info.Summary != "Queue in wizard-wars (wait until ready)" {
		t.Errorf("summary %q", info.Summary)
	}
	if info.NoFiles || len(info.Templates) != 1 || info.Templates[0] != "/text" || len(info.Vars) != 2 {
		t.Errorf("info %+v", info)
	}
	if len(info.Produces) != 1 || info.Produces[0].Role != RoleRequests || !info.Produces[0].Many {
		t.Errorf("produces %+v", info.Produces)
	}
	o.Text = "Add {who}'s feature"
	info, _ = m.DescribeStep(opts(t, o))
	if !info.NoFiles {
		t.Error("a typed request makes the step run without files")
	}
	o.Split = "weird"
	if _, err := m.DescribeStep(opts(t, o)); err == nil {
		t.Error("bad split accepted")
	}
}

func TestQueuePrepareOneJobPerRun(t *testing.T) {
	f := newFake()
	m := queueModule(f)
	file := writeFile(t, "ideas.md", "- One\n- Two\n")
	o := DefaultOptions()
	o.Project, o.Split, o.Quick = "p1", SplitList, true
	r := req(opts(t, o), file)

	jobs, err := m.PrepareStep(context.Background(), r)
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 1 || !reflect.DeepEqual(jobs[0].Inputs, []string{file}) {
		t.Fatalf("jobs %+v", jobs)
	}
	jo := jobs[0].Options.(JobOptions)
	if !reflect.DeepEqual(jo.Items, []string{"F-1", "F-2"}) {
		t.Errorf("items %v", jo.Items)
	}
	if f.items["F-1"].Title != "One" || !f.items["F-1"].Quick || !strings.Contains(f.items["F-2"].Request, "toolbox-pipeline:run1:q:0:1") {
		t.Errorf("queued %+v", f.items["F-1"])
	}

	// A retry finds the same items instead of queueing again.
	if _, err := m.PrepareStep(context.Background(), r); err != nil {
		t.Fatal(err)
	}
	if f.added != 2 {
		t.Errorf("queued twice: %d items", f.added)
	}
	// Another cell queues its own.
	r2 := r
	r2.Item.Index = 1
	if _, err := m.PrepareStep(context.Background(), r2); err != nil {
		t.Fatal(err)
	}
	if f.added != 4 {
		t.Errorf("a second cell should queue its own items, have %d", f.added)
	}
}

func TestQueueTextOnlyExpandsVars(t *testing.T) {
	f := newFake()
	m := queueModule(f)
	o := DefaultOptions()
	o.Project, o.Text = "p1", "Add {who}'s feature"
	jobs, err := m.PrepareStep(context.Background(), req(opts(t, o)))
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 1 || len(jobs[0].Inputs) != 0 {
		t.Fatalf("jobs %+v", jobs)
	}
	if !strings.HasPrefix(f.items["F-1"].Request, "Add Ada's feature") {
		t.Errorf("request %q", f.items["F-1"].Request)
	}
}

func TestQueueNothingToQueue(t *testing.T) {
	m := queueModule(newFake())
	o := DefaultOptions()
	o.Project = "p1"
	_, err := m.PrepareStep(context.Background(), req(opts(t, o), writeFile(t, "empty.md", "  \n")))
	if !core.IsCode(err, core.CodeValidation) {
		t.Fatalf("got %v", err)
	}
	_, err = m.PrepareStep(context.Background(), req(opts(t, o), filepath.Join(t.TempDir(), "gone.md")))
	if !core.IsCode(err, core.CodeNotFound) {
		t.Fatalf("a missing file is not_found, got %v", err)
	}
}

func TestQueueWaitsUntilReady(t *testing.T) {
	f := newFake()
	m := queueModule(f)
	file := writeFile(t, "ideas.md", "- One\n- Two\n- Three\n")
	o := DefaultOptions()
	o.Project, o.Split, o.WaitUntil = "p1", SplitList, WaitReady
	r := req(opts(t, o), file)
	ctx := context.Background()

	_, err := m.PrepareStep(ctx, r)
	if !core.IsCode(err, core.CodeWaiting) || core.WaitingForYou(err) {
		t.Fatalf("queued items are worked on: ErrWaiting, got %v", err)
	}
	f.setStage("F-1", foundry.StageBuilding)
	f.setStage("F-2", foundry.StageSpecReview)
	f.setStage("F-3", foundry.StageYourCheck)
	_, err = m.PrepareStep(ctx, r)
	if !core.WaitingForYou(err) {
		t.Fatalf("gates wait for you, got %v", err)
	}
	if ae := core.AsAppError(err); !strings.Contains(ae.Message, "F-2, F-3 are waiting") || !strings.Contains(ae.Hint, "F-2: spec review") {
		t.Errorf("message %q hint %q", ae.Message, ae.Hint)
	}
	// Gates passed by the person; F-1 still building.
	f.setStage("F-2", foundry.StageReady)
	f.setStage("F-3", foundry.StageDeploying)
	_, err = m.PrepareStep(ctx, r)
	if !core.IsCode(err, core.CodeWaiting) || core.WaitingForYou(err) || !strings.Contains(err.Error(), "F-1 is being built") {
		t.Fatalf("got %v", err)
	}
	// F-1 abandoned: the others are ready, so the step finishes.
	f.setStage("F-1", foundry.StageAbandoned)
	jobs, err := m.PrepareStep(ctx, r)
	if err != nil || len(jobs) != 1 {
		t.Fatalf("jobs %v err %v", jobs, err)
	}
}

func TestQueueWaitsUntilDone(t *testing.T) {
	f := newFake()
	m := queueModule(f)
	o := DefaultOptions()
	o.Project, o.Text, o.WaitUntil = "p1", "A thing", WaitDone
	r := req(opts(t, o))
	ctx := context.Background()
	if _, err := m.PrepareStep(ctx, r); !core.IsCode(err, core.CodeWaiting) {
		t.Fatalf("got %v", err)
	}
	f.setStage("F-1", foundry.StageReady) // ready is a gate: it needs a deploy
	if _, err := m.PrepareStep(ctx, r); !core.WaitingForYou(err) {
		t.Fatalf("ready waits for you when done is asked, got %v", err)
	}
	f.setStage("F-1", foundry.StageStuck)
	if _, err := m.PrepareStep(ctx, r); !core.WaitingForYou(err) {
		t.Fatalf("stuck waits for you, got %v", err)
	}
	f.setStage("F-1", foundry.StageDone)
	if jobs, err := m.PrepareStep(ctx, r); err != nil || len(jobs) != 1 {
		t.Fatalf("jobs %v err %v", jobs, err)
	}
	f.setStage("F-1", foundry.StageAbandoned)
	if _, err := m.PrepareStep(ctx, r); !core.IsCode(err, core.CodeValidation) {
		t.Fatalf("all abandoned must fail, got %v", err)
	}
}

func TestQueueRunAndOutputs(t *testing.T) {
	f := newFake()
	m := queueModule(f)
	file := writeFile(t, "ideas.md", "- Alpha\n- Beta\n")
	o := DefaultOptions()
	o.Project, o.Split = "p1", SplitList

	var result json.RawMessage
	var logs []string
	hooks := core.JobHooks{
		Log:    func(_ core.LogStream, l string) { logs = append(logs, l) },
		Result: func(r json.RawMessage) { result = r },
	}
	// Direct job (no Items): queues the file itself.
	jc := core.NewJobContext(core.JobContext{ID: "j", Inputs: []string{file}, Options: opts(t, o)}, hooks)
	if err := m.Run(context.Background(), jc); err != nil {
		t.Fatal(err)
	}
	if f.added != 2 || len(logs) != 2 {
		t.Fatalf("added %d logs %v", f.added, logs)
	}
	job := core.Job{Inputs: []string{file}, ResultJSON: string(result)}
	res, err := m.StepOutputs(job)
	if err != nil {
		t.Fatal(err)
	}
	if res.Vars["items"] != "F-1, F-2" || res.Vars["titles"] != "Alpha\nBeta" {
		t.Errorf("vars %v", res.Vars)
	}
	if len(res.Files) != 1 || res.Files[0].Path != file || res.Files[0].Role != RoleRequests {
		t.Errorf("files %+v", res.Files)
	}

	// Reporting job (Items set): queues nothing more.
	o.Items = []string{"F-1"}
	jc = core.NewJobContext(core.JobContext{ID: "j2", Inputs: []string{file}, Options: opts(t, o)}, hooks)
	if err := m.Run(context.Background(), jc); err != nil {
		t.Fatal(err)
	}
	if f.added != 2 {
		t.Errorf("a reporting job queued items: %d", f.added)
	}
	if !strings.Contains(string(result), `"F-1"`) || strings.Contains(string(result), `"F-2"`) {
		t.Errorf("result %s", result)
	}
}

// ── Deploy ready items ──

func deployModuleFor(f foundry.Factory) *deployModule { return &deployModule{m: queueModule(f)} }

func TestDeployDescribeAndPrepare(t *testing.T) {
	f := newFake()
	d := deployModuleFor(f)
	if _, err := d.DescribeStep(json.RawMessage(`{}`)); !core.IsCode(err, core.CodeValidation) {
		t.Fatalf("got %v", err)
	}
	info, err := d.DescribeStep(json.RawMessage(`{"project":"p1"}`))
	if err != nil || info.Summary != "Deploy ready items in wizard-wars" || !info.NoFiles {
		t.Fatalf("info %+v err %v", info, err)
	}
	if len(info.Produces) != 1 || info.Produces[0].Role != RoleDeployLog || info.Produces[0].Exts[0] != ".txt" {
		t.Errorf("produces %+v", info.Produces)
	}
	jobs, err := d.PrepareStep(context.Background(), core.StepRequest{Options: json.RawMessage(`{"project":"p1"}`),
		Item: core.StepItem{Files: []core.RunFile{{Path: "x.md"}}}})
	if err != nil || len(jobs) != 1 || len(jobs[0].Inputs) != 0 {
		t.Fatalf("jobs %+v err %v", jobs, err)
	}
}

func TestDeployWritesLog(t *testing.T) {
	pollEvery = time.Millisecond
	defer func() { pollEvery = 2 * time.Second }()
	f := newFake()
	for _, st := range []foundry.Stage{foundry.StageReady, foundry.StageReady, foundry.StageBuilding} {
		_, _ = f.AddItems(context.Background(), []foundry.NewItem{{ProjectID: "p1", Request: "x"}})
		f.setStage(fmt.Sprintf("F-%d", f.added), st)
	}
	f.onDeploy = func(f *fakeFactory, ids []string) {
		now := time.Now().UnixMilli()
		for _, id := range ids {
			f.runs[id] = []foundry.RunRecord{{ID: "r-" + id, ItemID: id, Kind: agent.KindDeploy, Status: foundry.RunOK, StartedAt: now}}
			f.term["r-"+id] = "\x1b[32mdeploying " + id + "\x1b[0m\r\nprogress 10%\rprogress 100%\r\ndone\r\n"
		}
		go func() {
			time.Sleep(10 * time.Millisecond)
			for _, id := range ids {
				f.setStage(id, foundry.StageDone)
			}
		}()
	}
	out := t.TempDir()
	var outputs []string
	var result json.RawMessage
	hooks := core.JobHooks{
		Output: func(p string) (core.Output, error) { outputs = append(outputs, p); return core.Output{Path: p}, nil },
		Result: func(r json.RawMessage) { result = r },
	}
	jc := core.NewJobContext(core.JobContext{ID: "j", Options: json.RawMessage(`{"project":"p1"}`), OutputDir: out}, hooks)
	if err := deployModuleFor(f).Run(context.Background(), jc); err != nil {
		t.Fatal(err)
	}
	if len(f.deployed) != 1 || !reflect.DeepEqual(f.deployed[0], []string{"F-1", "F-2"}) {
		t.Fatalf("deployed %v (the building item must be left alone)", f.deployed)
	}
	if len(outputs) != 1 || filepath.Ext(outputs[0]) != ".txt" || filepath.Dir(outputs[0]) != out {
		t.Fatalf("outputs %v", outputs)
	}
	b, _ := os.ReadFile(outputs[0])
	text := string(b)
	for _, want := range []string{"=== F-1 deploy", "deploying F-1", "progress 100%", "deploying F-2", "exit 0"} {
		if !strings.Contains(text, want) {
			t.Errorf("log lacks %q:\n%s", want, text)
		}
	}
	if strings.Contains(text, "\x1b") || strings.Contains(text, "progress 10%") || strings.Contains(text, "\r") {
		t.Errorf("log still has terminal control text:\n%q", text)
	}
	if !strings.Contains(string(result), `"deployed":["F-1","F-2"]`) {
		t.Errorf("result %s", result)
	}
	res, _ := deployModuleFor(f).StepOutputs(core.Job{Outputs: []core.Output{{ID: "o1", Path: outputs[0]}}})
	if len(res.Files) != 1 || res.Files[0].Role != RoleDeployLog || res.Files[0].OutputID != "o1" {
		t.Errorf("files %+v", res.Files)
	}
}

func TestDeployNothingReady(t *testing.T) {
	f := newFake()
	out := t.TempDir()
	jc := core.NewJobContext(core.JobContext{ID: "j", Options: json.RawMessage(`{"project":"p1"}`), OutputDir: out}, core.JobHooks{
		Output: func(p string) (core.Output, error) { t.Error("no output expected"); return core.Output{}, nil },
	})
	if err := deployModuleFor(f).Run(context.Background(), jc); err != nil {
		t.Fatal(err)
	}
	if len(f.deployed) != 0 {
		t.Error("deployed nothing expected")
	}
}

func TestDeployFailureStillWritesLog(t *testing.T) {
	pollEvery = time.Millisecond
	defer func() { pollEvery = 2 * time.Second }()
	f := newFake()
	_, _ = f.AddItems(context.Background(), []foundry.NewItem{{ProjectID: "p1", Request: "x"}})
	f.setStage("F-1", foundry.StageReady)
	f.onDeploy = func(f *fakeFactory, ids []string) {
		f.runs["F-1"] = []foundry.RunRecord{{ID: "r1", ItemID: "F-1", Kind: agent.KindDeploy, Status: foundry.RunFailed, ExitCode: 2, Error: "boom", StartedAt: time.Now().UnixMilli()}}
		f.setStage("F-1", foundry.StageStuck)
	}
	var outputs []string
	jc := core.NewJobContext(core.JobContext{ID: "j", Options: json.RawMessage(`{"project":"p1"}`), OutputDir: t.TempDir()}, core.JobHooks{
		Output: func(p string) (core.Output, error) { outputs = append(outputs, p); return core.Output{Path: p}, nil },
	})
	err := deployModuleFor(f).Run(context.Background(), jc)
	if err == nil || !strings.Contains(err.Error(), "F-1") {
		t.Fatalf("a stuck deploy must fail the job, got %v", err)
	}
	if len(outputs) != 1 {
		t.Fatalf("the log should still be written: %v", outputs)
	}
	b, _ := os.ReadFile(outputs[0])
	if !strings.Contains(string(b), "boom") || !strings.Contains(string(b), "exit 2") {
		t.Errorf("log %q", b)
	}
}

func TestDeployCancel(t *testing.T) {
	pollEvery = time.Millisecond
	defer func() { pollEvery = 2 * time.Second }()
	f := newFake()
	_, _ = f.AddItems(context.Background(), []foundry.NewItem{{ProjectID: "p1", Request: "x"}})
	f.setStage("F-1", foundry.StageReady)
	ctx, cancel := context.WithCancel(context.Background())
	f.onDeploy = func(f *fakeFactory, ids []string) { f.setStage("F-1", foundry.StageDeploying); cancel() }
	jc := core.NewJobContext(core.JobContext{ID: "j", Options: json.RawMessage(`{"project":"p1"}`), OutputDir: t.TempDir()}, core.JobHooks{})
	if err := deployModuleFor(f).Run(ctx, jc); err == nil {
		t.Fatal("a cancelled deploy wait must return an error")
	}
}

func TestStripANSI(t *testing.T) {
	got := stripANSI("\x1b[1;31mred\x1b[0m \x1b]0;title\x07ok\r\nline\x00 2\r")
	if got != "red ok\nline 2" && got != "red ok\nline 2\n" {
		t.Errorf("got %q", got)
	}
}
