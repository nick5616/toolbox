package glam

import (
	"context"
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"

	"toolbox/core"
)

func stepReq(opts any, files ...string) core.StepRequest {
	raw, _ := json.Marshal(opts)
	var rf []core.RunFile
	for _, f := range files {
		rf = append(rf, core.RunFile{Path: f})
	}
	return core.StepRequest{Options: raw, Item: core.StepItem{Index: 3, Files: rf, Vars: map[string]string{}}}
}

func jobOptions(t *testing.T, j core.StepJob) Options {
	t.Helper()
	raw, err := json.Marshal(j.Options)
	if err != nil {
		t.Fatal(err)
	}
	o, err := decodeOptions(raw)
	if err != nil {
		t.Fatal(err)
	}
	if err := o.validate(len(j.Inputs)); err != nil {
		t.Fatalf("prepared options are invalid: %v", err)
	}
	return o
}

func TestStepDescribe(t *testing.T) {
	m := newModule(t)
	if _, ok := any(m).(core.Chainable); !ok {
		t.Fatal("not Chainable")
	}
	defaults, _ := json.Marshal(m.StepDefaults())
	info, err := m.DescribeStep(defaults)
	if err != nil {
		t.Fatal(err)
	}
	if len(info.Produces) != 1 || info.Produces[0].Role != "glammed" || info.Summary == "" || len(info.Accepts.Extensions) == 0 {
		t.Fatalf("info = %+v", info)
	}
	if len(info.Warnings) == 0 {
		t.Error("no warning although the models aren't installed")
	}
	cases := []struct {
		name string
		mod  func(*StepOptions)
		bad  string
	}{
		{"mix", func(o *StepOptions) {}, ""},
		{"no look", func(o *StepOptions) { o.Mix = false }, "look"},
		{"bad look", func(o *StepOptions) { o.Mix, o.LookJSON = false, "{}" }, ""},
		{"look ok", func(o *StepOptions) { o.Mix, o.LookJSON = false, testLook }, ""},
		{"amount", func(o *StepOptions) { o.Amount = 2 }, "amount"},
		{"faces", func(o *StepOptions) { o.Faces = "picked" }, "faces"},
		{"format", func(o *StepOptions) { o.Format = "gif" }, "format"},
		{"move seconds", func(o *StepOptions) { o.Move, o.MoveSeconds = true, 1 }, "moveSeconds"},
		{"collection", func(o *StepOptions) { o.MixCollections = []string{"Bad Name"} }, "mixCollections"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			o := DefaultStepOptions()
			tc.mod(&o)
			raw, _ := json.Marshal(o)
			_, err := m.DescribeStep(raw)
			switch {
			case tc.name == "bad look":
				if err == nil {
					t.Error("invalid look accepted")
				}
			case tc.bad == "":
				if err != nil {
					t.Errorf("unexpected: %v", err)
				}
			default:
				if ae := core.AsAppError(err); ae == nil || ae.Fields[tc.bad] == "" {
					t.Errorf("err = %v", err)
				}
			}
		})
	}
	if _, err := m.DescribeStep(json.RawMessage(`{"nope":1}`)); err == nil {
		t.Error("unknown option accepted")
	}
	o := DefaultStepOptions()
	o.Move = true
	raw, _ := json.Marshal(o)
	if info, _ = m.DescribeStep(raw); info.Produces[0].Exts[0] != ".mp4" {
		t.Errorf("move produces %+v", info.Produces)
	}
}

func TestPrepareStepMix(t *testing.T) {
	host := &fakeHost{}
	m := moduleWithHost(t, host)
	o := DefaultStepOptions()
	o.Seed, o.Amount, o.Faces, o.Format = 100, 0.7, "largest", "png"
	req := stepReq(o, "/p/a.jpg", "/p/b.jpg")
	jobs, err := m.PrepareStep(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	if len(jobs) != 2 || len(host.mixes) != 2 {
		t.Fatalf("jobs %d, mixes %d", len(jobs), len(host.mixes))
	}
	for i, j := range jobs {
		got := jobOptions(t, j)
		wantSeed := uint32(100 + 3 + i)
		if len(j.Inputs) != 1 || got.Action != ActionSave || got.Seed != wantSeed || got.Amount != 0.7 ||
			got.Faces.Mode != "largest" || got.Format != "png" || !strings.Contains(got.LookJSON, "mix-") {
			t.Errorf("job %d = %+v", i, got)
		}
		if host.mixes[i].Seed != wantSeed || host.mixes[i].Wildness != mixWildness || !slices.Equal(host.mixes[i].Collections, o.MixCollections) {
			t.Errorf("mix %d = %+v", i, host.mixes[i])
		}
	}
	// The run parameter {collections} overrides the step's list.
	req.Item.Vars = map[string]string{CollectionsVar: "Kawaii, y2k, nope nope, kawaii"}
	host.mixes = nil
	if _, err := m.PrepareStep(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(host.mixes[0].Collections, []string{"kawaii", "y2k"}) {
		t.Errorf("collections = %v", host.mixes[0].Collections)
	}
	// Together steps pass every item.
	req2 := stepReq(o)
	req2.Items = []core.StepItem{{Index: 0, Files: []core.RunFile{{Path: "/p/x.jpg"}}}, {Index: 1, Files: []core.RunFile{{Path: "/p/y.jpg"}}}}
	if jobs, err = m.PrepareStep(context.Background(), req2); err != nil || len(jobs) != 2 {
		t.Fatalf("items: %v %d", err, len(jobs))
	}
	if left, _ := os.ReadDir(m.cfg.CacheDir + "/mix-tmp"); len(left) != 0 {
		t.Errorf("mix temp folders left: %v", left)
	}
}

func TestPrepareStepFixedLookAndMove(t *testing.T) {
	m := moduleWithHost(t, &fakeHost{})
	o := DefaultStepOptions()
	o.Mix, o.LookJSON, o.Move, o.MoveSeconds = false, testLook, true, 6
	jobs, err := m.PrepareStep(context.Background(), stepReq(o, "/p/a.jpg"))
	if err != nil || len(jobs) != 1 {
		t.Fatalf("%v %d", err, len(jobs))
	}
	got := jobOptions(t, jobs[0])
	if got.Action != ActionMove || got.Move == nil || got.Move.Seconds != 6 || got.Move.GIF || got.LookJSON != testLook {
		t.Errorf("options = %+v", got)
	}
	// A fixed look is required.
	o.LookJSON = ""
	if _, err := m.PrepareStep(context.Background(), stepReq(o, "/p/a.jpg")); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeValidation {
		t.Errorf("no look = %v", err)
	}
}

func TestPrepareStepWaitsWithoutAWindow(t *testing.T) {
	m := moduleWithHost(t, &fakeHost{down: true})
	_, err := m.PrepareStep(context.Background(), stepReq(DefaultStepOptions(), "/p/a.jpg"))
	if ae := core.AsAppError(err); ae == nil || ae.Code != core.CodeWaiting || !strings.Contains(ae.Message, "Open Toolbox") {
		t.Fatalf("err = %v", err)
	}
	// No broker at all waits too.
	if _, err := newModule(t).PrepareStep(context.Background(), stepReq(DefaultStepOptions(), "/p/a.jpg")); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeWaiting {
		t.Errorf("no broker = %v", err)
	}
}

func TestPrepareStepBadMix(t *testing.T) {
	m := moduleWithHost(t, &fakeHost{mixReply: `{"not":"a look"}`})
	if _, err := m.PrepareStep(context.Background(), stepReq(DefaultStepOptions(), "/p/a.jpg")); core.AsAppError(err) == nil {
		t.Error("a bad mixed look was passed on")
	}
}

func TestStepOutputs(t *testing.T) {
	m := newModule(t)
	res, err := m.StepOutputs(core.Job{Outputs: []core.Output{{Path: "/o/a.jpg"}, {Path: "/o/b.jpg"}}})
	if err != nil || len(res.Files) != 2 || res.Files[0].Role != "glammed" || res.Vars == nil {
		t.Fatalf("outputs = %+v, %v", res, err)
	}
	if res, _ = m.StepOutputs(core.Job{}); res.Files == nil {
		t.Error("nil files")
	}
}
