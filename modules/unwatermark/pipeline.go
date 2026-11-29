package unwatermark

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"

	"toolbox/core"
)

var _ core.Chainable = (*Module)(nil)

// LearnHere is the step's Watermark value that learns the logo from the
// run's own pictures.
const LearnHere = "learn"

// StepOptions are the step's options. Watermark is a saved logo's ID or
// LearnHere.
type StepOptions struct {
	Watermark  string  `json:"watermark"`
	Method     Method  `json:"method"`
	Strength   float64 `json:"strength"`
	CleanEdges bool    `json:"cleanEdges"`
	NeedsLook  float64 `json:"needsLook"`
}

// DefaultStepOptions learn the logo from the run's pictures.
func DefaultStepOptions() StepOptions {
	o := DefaultOptions()
	return StepOptions{Watermark: LearnHere, Method: o.Method, Strength: o.Strength, CleanEdges: o.CleanEdges, NeedsLook: o.NeedsLook}
}

// Options converts step options to job options.
func (s StepOptions) Options() Options {
	o := DefaultOptions()
	o.Method, o.Strength, o.CleanEdges, o.NeedsLook = s.Method, s.Strength, s.CleanEdges, s.NeedsLook
	if s.Watermark == LearnHere || s.Watermark == "" {
		o.Learn = true
	} else {
		o.Watermark = WatermarkRef{ID: s.Watermark}
	}
	return o
}

func decodeStep(raw json.RawMessage) (StepOptions, error) {
	o := DefaultStepOptions()
	if len(bytes.TrimSpace(raw)) != 0 {
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&o); err != nil {
			return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
		}
	}
	if err := o.Options().Validate(); err != nil {
		return o, plainProblem(err)
	}
	return o, nil
}

func plainProblem(err error) error {
	ae := core.AsAppError(err)
	if ae == nil || len(ae.Fields) == 0 {
		return err
	}
	for _, msg := range ae.Fields {
		return core.ValidationError(msg, ae.Fields)
	}
	return err
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultStepOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	summary := "learn the logo from these pictures"
	if o.Watermark != LearnHere && o.Watermark != "" {
		summary = "saved logo"
		if t, err := m.store.Load(o.Watermark); err == nil {
			summary = t.Name
		}
	}
	switch o.Method {
	case MethodUnblend:
		summary += " · un-blend only"
	case MethodFill:
		summary += " · fill"
	}
	warnings := []string{}
	if o.Watermark != LearnHere && o.Watermark != "" {
		if _, err := m.store.Load(o.Watermark); err != nil {
			warnings = append(warnings, "The saved logo this step uses was deleted")
		}
	}
	return core.StepInfo{
		Accepts:  m.Descriptor().Accepts,
		Produces: []core.StepProduct{{Role: "image", Label: "Picture", Kind: core.KindImage, Many: true}},
		Vars: []core.StepVar{
			{Name: "cleaned", Label: "Pictures cleaned", Type: core.ValueNumber},
			{Name: "needs_look", Label: "Pictures that need a look", Type: core.ValueNumber},
		},
		Templates: []string{},
		Warnings:  warnings,
		Secrets:   []core.StepSecret{},
		Summary:   summary,
	}, nil
}

// PrepareStep implements core.Chainable: one job with every picture.
func (m *Module) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	if len(req.Item.Files) == 0 {
		return nil, core.ValidationError("There's no picture to clean", nil)
	}
	inputs := make([]string, 0, len(req.Item.Files))
	for _, f := range req.Item.Files {
		if err := core.ValidateFileInputs([]string{f.Path}, Accepts()); err != nil {
			return nil, plainProblem(err)
		}
		inputs = append(inputs, f.Path)
	}
	return []core.StepJob{{Inputs: inputs, Options: o.Options()}}, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	for _, out := range job.Outputs {
		name := out.Name
		if name == "" {
			name = filepath.Base(out.Path)
		}
		res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: name, Kind: core.KindImage,
			Role: "image", RoleLabel: "Picture", OutputID: out.ID})
	}
	res.Vars["cleaned"] = fmt.Sprint(len(res.Files))
	var r Result
	if job.ResultJSON != "" && json.Unmarshal([]byte(job.ResultJSON), &r) == nil {
		res.Vars["needs_look"] = fmt.Sprint(len(r.NeedsLook))
	} else {
		res.Vars["needs_look"] = "0"
	}
	return res, nil
}
