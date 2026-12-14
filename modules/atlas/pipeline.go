package atlas

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"

	"toolbox/core"
)

var _ core.Chainable = (*Module)(nil)

// Step roles and variables.
const (
	RoleRelated = "related"
	RoleList    = "list"
)

// decodeOver decodes raw strictly over o.
func decodeOver(raw json.RawMessage, o Options) (Options, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&o); err != nil {
		return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
	}
	return o, nil
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeOptions(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	if err := o.Validate(); err != nil {
		return core.StepInfo{}, err
	}
	summary := fmt.Sprintf("Up to %d per file", o.Limit)
	if o.Similar {
		summary += " · looks and reads alike"
	}
	return core.StepInfo{
		Accepts: core.Accepts{Any: true},
		Produces: []core.StepProduct{
			{Role: RoleRelated, Label: "Related file or note", Many: true},
			{Role: RoleList, Label: "List of related items", Kind: core.KindDocument, Exts: []string{".md"}},
		},
		Vars: []core.StepVar{
			{Name: "related", Label: "Related names", Type: core.ValueText},
			{Name: "count", Label: "How many related", Type: core.ValueNumber},
		},
		Templates: []string{},
		Warnings:  []string{},
		Summary:   summary,
	}, nil
}

// PrepareStep implements core.Chainable: one job per file.
func (m *Module) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeOptions(req.Options)
	if err != nil {
		return nil, err
	}
	if err := o.Validate(); err != nil {
		return nil, err
	}
	var jobs []core.StepJob
	for _, f := range req.Item.Files {
		jobs = append(jobs, core.StepJob{Inputs: []string{f.Path}, Options: o})
	}
	if len(jobs) == 0 {
		return nil, core.ValidationError("There is no file or note to look at", nil)
	}
	return jobs, nil
}

// StepOutputs implements core.Chainable. The related files are existing
// files, so they carry no OutputID: a run's clean-up never touches them.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r Result
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, fmt.Errorf("read related result: %w", err)
		}
	}
	names := make([]string, 0, len(r.Items))
	for _, it := range r.Items {
		res.Files = append(res.Files, core.RunFile{
			Path: it.Path, Name: filepath.Base(it.Path), Kind: core.KindForPath(it.Path), Role: RoleRelated, RoleLabel: "Related file or note",
		})
		names = append(names, it.Name)
	}
	for _, out := range job.Outputs {
		res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: out.Name, Kind: out.Kind, OutputID: out.ID, Role: RoleList, RoleLabel: "List of related items"})
	}
	res.Vars["related"] = strings.Join(names, "\n")
	res.Vars["count"] = fmt.Sprint(len(r.Items))
	return res, nil
}
