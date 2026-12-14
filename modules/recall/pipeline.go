package recall

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"toolbox/core"
)

var _ core.Chainable = (*Module)(nil)

// Step role.
const RoleAnswer = "answer"

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// DescribeStep implements core.Chainable. The question may hold {variables};
// they are checked once the step has them.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeOptions(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	if err := o.Validate(); err != nil {
		return core.StepInfo{}, err
	}
	var warnings []string
	if m.e.cfg.Text == nil {
		warnings = append(warnings, "Download a model in Local Chat first")
	} else if _, err := m.e.cfg.Text.Ready(); err != nil {
		if ae := core.AsAppError(err); ae != nil {
			warnings = append(warnings, ae.Message)
		}
	}
	if warnings == nil {
		warnings = []string{}
	}
	return core.StepInfo{
		Accepts: core.Accepts{Extensions: []string{}, Any: true}, NoFiles: true,
		Produces: []core.StepProduct{{Role: RoleAnswer, Label: "Answer", Kind: core.KindDocument, Exts: []string{".md"}}},
		Vars: []core.StepVar{
			{Name: "answer", Label: "Answer", Type: core.ValueText},
			{Name: "sources", Label: "Sources read", Type: core.ValueText},
		},
		Templates: []string{"/question"},
		Warnings:  warnings,
		Summary:   clip(oneLine(o.Question), 50),
	}, nil
}

// PrepareStep implements core.Chainable: one question, one job, whatever
// files arrive (they only supply {name}-style variables).
func (m *Module) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeOptions(req.Options)
	if err != nil {
		return nil, err
	}
	maps := []map[string]string{req.Item.Vars}
	if len(req.Item.Files) > 0 {
		maps = append(maps, core.FileVars(req.Item.Files[0]))
	}
	q, missing := core.ExpandVars(o.Question, maps...)
	if len(missing) > 0 {
		return nil, core.ValidationError("The question uses {"+missing[0]+"}, which no earlier step makes", nil)
	}
	o.Question = strings.TrimSpace(q)
	if err := o.Validate(); err != nil {
		return nil, err
	}
	return []core.StepJob{{Inputs: []string{}, Options: o}}, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	for _, out := range job.Outputs {
		res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: out.Name, Kind: core.KindDocument, OutputID: out.ID, Role: RoleAnswer, RoleLabel: "Answer"})
	}
	if job.ResultJSON != "" {
		var r Result
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, fmt.Errorf("read the answer: %w", err)
		}
		res.Vars["answer"] = r.Answer
		res.Vars["sources"] = strings.Join(r.Sources, "\n")
	}
	return res, nil
}
