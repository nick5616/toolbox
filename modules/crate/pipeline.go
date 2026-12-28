package crate

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"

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

// firstField reduces a field-error to its first message.
func firstField(err error) error {
	ae := core.AsAppError(err)
	if ae == nil || len(ae.Fields) == 0 {
		return err
	}
	keys := make([]string, 0, len(ae.Fields))
	for k := range ae.Fields {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return core.ValidationError(ae.Fields[keys[0]], ae.Fields)
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	info := core.StepInfo{
		Secrets:   []core.StepSecret{},
		Templates: []string{"/folder", "/packName"},
		Warnings:  []string{},
		Vars:      []core.StepVar{},
		Produces:  []core.StepProduct{},
	}
	if o.PasswordRef != "" {
		return info, core.ValidationError("Passwords can't be saved in a pipeline", map[string]string{"passwordRef": "Passwords can't be saved in a pipeline"})
	}
	// templates may hold {vars}: only check the shape of what isn't one
	check := o
	if hasBrace(o.Folder) {
		check.Folder = ""
		check.Dest = DestLibrary
	}
	check.PackName = ""
	if fields := optionFields(check); len(fields) > 0 && !(o.Dest == DestFolder && hasBrace(o.Folder)) {
		return info, firstField(core.ValidationError("Check the options", fields))
	}
	switch o.action() {
	case ActionExtract:
		info.Accepts = core.Accepts{Extensions: slices.Clone(Extensions)}
		info.Produces = []core.StepProduct{{Role: "files", Label: "Unpacked files", Many: true}}
		info.Vars = []core.StepVar{{Name: "folder", Label: "Folder unpacked into", Type: core.ValueText}}
		info.Summary = "Unpack archives" + map[Dest]string{DestBeside: " · next to the archive", DestFolder: " · into a chosen folder"}[o.Dest]
	case ActionTest:
		info.Accepts = core.Accepts{Extensions: slices.Clone(Extensions)}
		info.Produces = []core.StepProduct{{Label: "Archive", Many: true}}
		info.Summary = "Test archives"
	case ActionPack:
		format := o.PackFormat
		if format == "" {
			format = PackZip
		}
		info.Accepts = core.Accepts{Any: true}
		info.Produces = []core.StepProduct{{Role: "archive", Label: "Archive", Kind: core.KindOther, Exts: []string{"." + string(format)}}}
		info.Summary = "Make a " + string(format)
	}
	return info, nil
}

func hasBrace(s string) bool {
	for _, c := range s {
		if c == '{' {
			return true
		}
	}
	return false
}

// PrepareStep implements core.Chainable: one job per archive to unpack or
// test; one job for all of an item's files to pack.
func (m *Module) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	o.PasswordRef = ""
	files := req.Item.Files
	if len(req.Items) > 0 {
		files = nil
		for _, it := range req.Items {
			files = append(files, it.Files...)
		}
	}
	if len(files) == 0 {
		return nil, core.ValidationError("There are no files to work on", nil)
	}
	expand := func(tpl string, f core.RunFile) (string, error) {
		out, missing := core.ExpandVars(tpl, req.Item.Vars, core.FileVars(f))
		if len(missing) > 0 {
			return "", core.ValidationError(fmt.Sprintf("{%s} has no value here", missing[0]), nil)
		}
		return out, nil
	}
	switch o.action() {
	case ActionPack:
		inputs := make([]string, 0, len(files))
		for _, f := range files {
			if !slices.Contains(inputs, f.Path) {
				inputs = append(inputs, f.Path)
			}
		}
		if o.PackName, err = expand(o.PackName, files[0]); err != nil {
			return nil, err
		}
		if o.Folder != "" {
			if o.Folder, err = expand(o.Folder, files[0]); err != nil {
				return nil, err
			}
		}
		raw, _ := json.Marshal(o)
		if err := m.validate(inputs, raw); err != nil {
			return nil, firstField(err)
		}
		return []core.StepJob{{Inputs: inputs, Options: o}}, nil
	default:
		var jobs []core.StepJob
		for _, f := range files {
			jo := o
			if jo.Folder, err = expand(o.Folder, f); err != nil {
				return nil, err
			}
			raw, _ := json.Marshal(jo)
			if err := m.validate([]string{f.Path}, raw); err != nil {
				return nil, firstField(err)
			}
			jobs = append(jobs, core.StepJob{Inputs: []string{f.Path}, Options: jo})
		}
		return jobs, nil
	}
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	o, _ := core.DecodeOptionsJSON[Options](json.RawMessage(job.OptionsJSON))
	switch o.action() {
	case ActionTest:
		for _, in := range job.Inputs { // the files pass through
			res.Files = append(res.Files, core.RunFile{Path: in, Name: filepath.Base(in)})
		}
	case ActionPack:
		for _, out := range job.Outputs {
			res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: out.Name, Kind: out.Kind, OutputID: out.ID, Role: "archive", RoleLabel: "Archive"})
		}
	default:
		var r ExtractResult
		if job.ResultJSON != "" {
			_ = json.Unmarshal([]byte(job.ResultJSON), &r)
		}
		res.Vars["folder"] = r.Folder
		for _, out := range job.Outputs {
			res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: out.Name, Kind: out.Kind, OutputID: out.ID, Role: "files", RoleLabel: "Unpacked file"})
		}
		if r.Folder != "" {
			if _, err := os.Stat(r.Folder); err != nil {
				res.Vars["folder"] = ""
			}
		}
	}
	return res, nil
}
