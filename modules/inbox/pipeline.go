package inbox

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"toolbox/core"
)

var _ core.Chainable = (*Module)(nil)

// decodeStep decodes step options strictly over the defaults.
func decodeStep(raw json.RawMessage) (Options, error) {
	o := DefaultOptions()
	if len(bytes.TrimSpace(raw)) == 0 {
		return o, nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&o); err != nil {
		return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
	}
	return o, nil
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// DescribeStep implements core.Chainable. The step takes files, text or both:
// with no files it adds the text alone ("Add to Inbox" at the end of a
// pipeline that only makes a message).
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	summary := "Add the files"
	if t := strings.TrimSpace(o.Text); t != "" {
		summary = "Add the text and files"
	}
	if p := strings.TrimSpace(o.Project); p != "" {
		summary += " · for " + p
	}
	return core.StepInfo{
		Accepts:   core.Accepts{Any: true, URLs: true},
		Produces:  []core.StepProduct{{Role: "file", Label: "Inbox copy", Many: true}},
		Vars:      []core.StepVar{{Name: "added", Label: "Items added", Type: core.ValueNumber}},
		NoFiles:   true,
		Secrets:   []core.StepSecret{},
		Templates: []string{"/text", "/project"},
		Warnings:  []string{},
		Summary:   summary,
	}, nil
}

// PrepareStep implements core.Chainable: one job per item, with its files.
func (m *Module) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	files := req.Item.Files
	var inputs []string
	fileVars := map[string]string{}
	for i, f := range files {
		inputs = append(inputs, f.Path)
		if i == 0 {
			fileVars = core.FileVars(f)
		}
	}
	text, _ := core.ExpandVars(o.Text, req.Item.Vars, fileVars)
	project, _ := core.ExpandVars(o.Project, req.Item.Vars, fileVars)
	if len(inputs) == 0 && strings.TrimSpace(text) == "" {
		return nil, core.ValidationError("There is nothing to add to the Inbox", nil)
	}
	return []core.StepJob{{Inputs: inputs, Options: Options{Text: text, Project: strings.TrimSpace(project)}}}, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	for _, out := range job.Outputs {
		res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: out.Name, Kind: out.Kind, OutputID: out.ID, Role: "file", RoleLabel: "Inbox copy"})
	}
	n := len(job.Outputs)
	var o Options
	if json.Unmarshal([]byte(job.OptionsJSON), &o) == nil && strings.TrimSpace(o.Text) != "" {
		n++
	}
	res.Vars["added"] = fmt.Sprint(n)
	return res, nil
}
