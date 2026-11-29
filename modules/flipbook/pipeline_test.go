package flipbook

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"toolbox/core"
)

func TestDescribeStep(t *testing.T) {
	m := New(Deps{})
	info, err := m.DescribeStep(nil)
	if err != nil {
		t.Fatal(err)
	}
	if !info.Together || len(info.Produces) != 1 || info.Produces[0].Role != RoleVideo || info.Produces[0].Kind != core.KindVideo {
		t.Fatalf("%+v", info)
	}
	if len(info.Templates) != 1 || info.Templates[0] != "/name" {
		t.Errorf("templates %v", info.Templates)
	}
	types := map[string]core.ValueType{}
	for _, v := range info.Vars {
		types[v.Name] = v.Type
	}
	if types["frames"] != core.ValueNumber || types["seconds"] != core.ValueNumber || len(types) != 2 {
		t.Errorf("vars %v", types)
	}
	gif, err := m.DescribeStep(json.RawMessage(`{"format":"gif"}`))
	if err != nil || gif.Produces[0].Role != RoleImage || gif.Produces[0].Exts[0] != ".gif" {
		t.Fatalf("gif: %+v %v", gif, err)
	}
	if label := m.Descriptor().Name; label != "Flipbook" {
		t.Errorf("name %q", label)
	}
}

// The pipeline editor's catalogue fixture (frontend/src/pipelines/catalogFixture.ts
// STEP_DEFAULTS.flipbook) and DEFAULT_FLIPBOOK_STEP carry this exact JSON.
func TestDefaultStepJSONMatchesFrontendFixture(t *testing.T) {
	raw, err := json.Marshal(DefaultStepOptions())
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"size":"hd","fit":"cover","fps":12,"hold":1,"format":"mp4","scale":0,"pad":"","loops":1,"pingPong":false,"sort":"name","overlay":"","paper":"#f6f1e3","name":"Stop-motion {date}"}`
	if string(raw) != want {
		t.Errorf("default step JSON changed:\n got %s\nwant %s\n(update catalogFixture.ts and steps/flipbook.tsx too)", raw, want)
	}
}

func TestStepOptionsValidate(t *testing.T) {
	if err := DefaultStepOptions().Validate(); err != nil {
		t.Fatal(err)
	}
	cases := map[string]func(*StepOptions){
		"size": func(o *StepOptions) { o.Size = "huge" }, "fit": func(o *StepOptions) { o.Fit = "stretch" },
		"fps": func(o *StepOptions) { o.FPS = 7 }, "hold": func(o *StepOptions) { o.Hold = 61 },
		"format": func(o *StepOptions) { o.Format = "mov" }, "scale": func(o *StepOptions) { o.Scale = 9 },
		"pad": func(o *StepOptions) { o.Pad = "4:3" }, "loops": func(o *StepOptions) { o.Loops = 0 },
		"sort": func(o *StepOptions) { o.Sort = "given" }, "paper": func(o *StepOptions) { o.Paper = "cream" },
		"name": func(o *StepOptions) { o.Name = "../escape" },
	}
	for field, edit := range cases {
		o := DefaultStepOptions()
		edit(&o)
		var ae *core.AppError
		if err := o.Validate(); !errors.As(err, &ae) || ae.Fields[field] == "" {
			t.Errorf("%s: %v", field, err)
		}
		raw, _ := json.Marshal(o)
		if _, err := New(Deps{}).DescribeStep(raw); err == nil {
			t.Errorf("%s: DescribeStep accepted it", field)
		}
	}
	if _, err := New(Deps{}).DescribeStep(json.RawMessage(`{"nope":1}`)); err == nil {
		t.Error("unknown option accepted")
	}
}

func TestStepStubs(t *testing.T) {
	m := New(Deps{})
	var ae *core.AppError
	if _, err := m.PrepareStep(context.Background(), core.StepRequest{}); !errors.As(err, &ae) || ae.Code != core.CodeNotImplemented {
		t.Errorf("PrepareStep: %v", err)
	}
	if _, err := m.StepOutputs(core.Job{}); !errors.As(err, &ae) || ae.Code != core.CodeNotImplemented {
		t.Errorf("StepOutputs: %v", err)
	}
}

func TestJobValidate(t *testing.T) {
	m := New(Deps{})
	exp := DefaultExportOptions()
	photos := DefaultImportPhotoOptions()
	video := DefaultImportVideoOptions()
	video.EndMs = 2000
	step := DefaultStepOptions()
	cases := []struct {
		name   string
		o      JobOptions
		inputs int
		ok     bool
	}{
		{"export", JobOptions{Action: ActionExport, Project: "p", Export: &exp}, 0, true},
		{"export no project", JobOptions{Action: ActionExport, Export: &exp}, 0, false},
		{"export no options", JobOptions{Action: ActionExport, Project: "p"}, 0, false},
		{"photos", JobOptions{Action: ActionImportPhotos, Project: "p", Photos: &photos}, 3, true},
		{"photos none", JobOptions{Action: ActionImportPhotos, Project: "p", Photos: &photos}, 0, false},
		{"video", JobOptions{Action: ActionImportVideo, Project: "p", Video: &video}, 1, true},
		{"video two", JobOptions{Action: ActionImportVideo, Project: "p", Video: &video}, 2, false},
		{"package", JobOptions{Action: ActionImportPackage, Package: &ImportPackageOptions{}}, 1, true},
		{"step", JobOptions{Action: ActionStep, Step: &step}, 4, true},
		{"step none", JobOptions{Action: ActionStep, Step: &step}, 0, false},
		{"unknown", JobOptions{Action: "dance"}, 0, false},
	}
	for _, c := range cases {
		raw, _ := json.Marshal(c.o)
		err := m.Validate(make([]string, c.inputs), raw)
		if (err == nil) != c.ok {
			t.Errorf("%s: %v", c.name, err)
		}
	}
	if m.IsInteractive(json.RawMessage(`{"action":"import-photos"}`)) != true || m.IsInteractive(json.RawMessage(`{"action":"export"}`)) {
		t.Error("IsInteractive")
	}
	var ae *core.AppError
	if err := m.Run(context.Background(), nil); !errors.As(err, &ae) || ae.Code != core.CodeNotImplemented {
		t.Errorf("Run: %v", err)
	}
}

func TestExportOptionsValidate(t *testing.T) {
	if err := DefaultExportOptions().Validate(); err != nil {
		t.Fatal(err)
	}
	cases := map[string]func(*ExportOptions){
		"format": func(o *ExportOptions) { o.Format = "avi" }, "from": func(o *ExportOptions) { o.From = -1 },
		"to": func(o *ExportOptions) { o.From, o.To = 5, 2 }, "scale": func(o *ExportOptions) { o.Scale = 9 },
		"pad": func(o *ExportOptions) { o.Pad = "2:1" }, "loops": func(o *ExportOptions) { o.Loops = 21 },
		"name": func(o *ExportOptions) { o.Name = `a\b` },
	}
	for field, edit := range cases {
		o := DefaultExportOptions()
		edit(&o)
		var ae *core.AppError
		if err := o.Validate(); !errors.As(err, &ae) || ae.Fields[field] == "" {
			t.Errorf("%s: %v", field, err)
		}
	}
}

func TestImportOptionsValidate(t *testing.T) {
	if err := DefaultImportPhotoOptions().Validate(); err != nil {
		t.Fatal(err)
	}
	v := DefaultImportVideoOptions()
	v.EndMs = 1000
	if err := v.Validate(); err != nil {
		t.Fatal(err)
	}
	v.EndMs = 0
	if v.Validate() == nil {
		t.Error("empty range accepted")
	}
	p := DefaultImportPhotoOptions()
	p.After = "x"
	if p.Validate() == nil {
		t.Error("bad frame id accepted")
	}
}
