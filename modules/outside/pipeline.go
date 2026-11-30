package outsidetool

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/core/outside"
)

// StepDefaults implements core.Chainable: the manifest's option defaults.
func (mod *Module) StepDefaults() any { return mod.m.Defaults() }

// templateOptions are the options whose text may use {vars}.
func (mod *Module) templateOptions() []outside.Option {
	var out []outside.Option
	for _, o := range mod.m.Options {
		if o.Type == outside.OptText || o.Type == outside.OptFile || o.Type == outside.OptFolder {
			out = append(out, o)
		}
	}
	return out
}

// DescribeStep implements core.Chainable.
func (mod *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	opts, err := mod.m.DecodeOptions(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	produces := append([]core.StepProduct{}, mod.m.Produces...)
	vars := append([]core.StepVar{}, mod.m.Vars...)
	if !slices.ContainsFunc(vars, func(v core.StepVar) bool { return v.Name == "summary" }) {
		vars = append(vars, core.StepVar{Name: "summary", Label: "Summary", Type: core.ValueText})
	}
	templates := []string{}
	for _, o := range mod.templateOptions() {
		templates = append(templates, "/"+o.ID)
	}
	warnings := []string{}
	if mod.m.Kind == outside.KindLaunch {
		warnings = append(warnings, mod.m.Name+" opens its own program, so it can't run as an automatic step")
	} else if e, ok := mod.mgr.get(mod.id); ok {
		mod.mgr.mu.Lock()
		st, msg, _ := e.status()
		mod.mgr.mu.Unlock()
		if st == core.OutsideNeedsApproval || st == core.OutsideNotSetUp || st == core.OutsideDisabled {
			warnings = append(warnings, msg)
		}
	}
	return core.StepInfo{
		Accepts:  mod.desc.Accepts,
		Produces: produces,
		Vars:     vars,
		NoFiles:  len(mod.m.Accepts.Extensions) == 0,
		// A tool that takes its files together gets every file of the run at
		// once (CHAOS over a folder of recordings), not one job per file.
		Together:  !mod.m.Accepts.PerFile && len(mod.m.Accepts.Extensions) > 0,
		Secrets:   []core.StepSecret{},
		Templates: templates,
		Warnings:  warnings,
		Summary:   mod.stepSummary(opts),
	}, nil
}

// stepSummary shows the primary options: "Videos at once: 2 · Subtitles: None".
func (mod *Module) stepSummary(opts map[string]any) string {
	var parts []string
	for _, o := range mod.m.Options {
		if !o.Primary {
			continue
		}
		parts = append(parts, o.Label+": "+optionText(o, opts[o.ID]))
	}
	if len(parts) == 0 {
		return mod.m.Name
	}
	return strings.Join(parts, " · ")
}

func optionText(o outside.Option, v any) string {
	switch x := v.(type) {
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	case bool:
		if x {
			return "on"
		}
		return "off"
	case string:
		switch o.Type {
		case outside.OptChoice:
			for _, c := range o.Choices {
				if c[0] == x {
					return c[1]
				}
			}
		case outside.OptFile, outside.OptFolder:
			if x != "" {
				return filepath.Base(filepath.FromSlash(x))
			}
		}
		if x == "" {
			return "none"
		}
		return x
	}
	return ""
}

// expandOptions expands {vars} in the text, file and folder options and
// decodes the result.
func (mod *Module) expandOptions(raw json.RawMessage, item core.StepItem, file core.RunFile) (map[string]any, error) {
	var in map[string]json.RawMessage
	if t := strings.TrimSpace(string(raw)); t != "" && t != "null" {
		if err := json.Unmarshal(raw, &in); err != nil {
			return nil, core.ValidationError("The options can't be read", nil)
		}
	}
	for _, o := range mod.templateOptions() {
		v, ok := in[o.ID]
		if !ok {
			continue
		}
		var tpl string
		if json.Unmarshal(v, &tpl) != nil {
			continue
		}
		out, missing := core.ExpandVars(tpl, item.Vars, core.FileVars(file))
		if len(missing) > 0 {
			return nil, core.ValidationError(fmt.Sprintf("%s uses {%s}, which no earlier step makes", o.Label, missing[0]), nil)
		}
		b, _ := json.Marshal(out)
		in[o.ID] = b
	}
	b, err := json.Marshal(in)
	if err != nil {
		return nil, fmt.Errorf("encode options: %w", err)
	}
	return mod.m.DecodeOptions(b)
}

// PrepareStep implements core.Chainable: one job per item, or one per file
// when the tool takes one file at a time.
func (mod *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	if mod.m.Kind == outside.KindLaunch {
		return nil, core.ValidationError(mod.m.Name+" opens its own program; it can't run as an automatic step", nil)
	}
	if err := mod.approvalProblem(); err != nil {
		if ae := core.AsAppError(err); ae != nil && strings.HasPrefix(ae.Message, "Approve ") {
			return nil, core.ErrWaitingForYou("Approve "+mod.m.Name+"'s command in Settings", approveHint)
		}
		return nil, core.ErrWaitingForYou(core.AsAppError(err).Message, approveHint)
	}
	if r, bad := outside.FirstProblem(mod.mgr.ensureChecks(ctx, mod.id, checkFresh)); bad {
		return nil, core.ErrWaiting(r.Message, r.Hint)
	}
	item := req.Item
	files := item.Files
	if len(req.Items) > 0 { // a together step: every merged item's files
		item = req.Items[0]
		files = nil
		for _, it := range req.Items {
			files = append(files, it.Files...)
		}
	}
	if len(files) == 0 && len(mod.m.Accepts.Extensions) > 0 {
		return nil, core.ValidationError("There's no file for "+mod.m.Name, nil)
	}
	if len(mod.m.Accepts.Extensions) == 0 {
		opts, err := mod.expandOptions(req.Options, item, core.RunFile{})
		if err != nil {
			return nil, err
		}
		return []core.StepJob{{Inputs: []string{}, Options: opts}}, nil
	}
	if mod.m.Accepts.PerFile {
		jobs := make([]core.StepJob, 0, len(files))
		for _, f := range files {
			opts, err := mod.expandOptions(req.Options, item, f)
			if err != nil {
				return nil, err
			}
			jobs = append(jobs, core.StepJob{Inputs: []string{f.Path}, Options: opts})
		}
		return jobs, nil
	}
	if len(files) > mod.m.Accepts.MaxInputs {
		return nil, core.ValidationError(fmt.Sprintf("%s takes at most %d files at once", mod.m.Name, mod.m.Accepts.MaxInputs), nil)
	}
	opts, err := mod.expandOptions(req.Options, item, files[0])
	if err != nil {
		return nil, err
	}
	paths := make([]string, len(files))
	for i, f := range files {
		paths[i] = f.Path
	}
	return []core.StepJob{{Inputs: paths, Options: opts}}, nil
}

// stepResult is what StepOutputs reads from a job's result. It is local so
// this package doesn't depend on how the runners name the field.
type stepResult struct {
	Summary string            `json:"summary"`
	Vars    map[string]string `json:"vars"`
	Outputs []struct {
		Path string `json:"path"`
		Role string `json:"role"`
	} `json:"outputs"`
}

// StepOutputs implements core.Chainable.
func (mod *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r stepResult
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return core.StepResult{}, fmt.Errorf("read %s's result: %w", mod.m.Name, err)
		}
	}
	for _, v := range mod.m.Vars {
		if val, ok := r.Vars[v.Name]; ok {
			res.Vars[v.Name], _ = core.CapVar(val)
		}
	}
	if _, declared := res.Vars["summary"]; !declared {
		s := r.Summary
		if s == "" {
			s = r.Vars["summary"]
		}
		res.Vars["summary"], _ = core.CapVar(s)
	}
	roles := map[string]string{}
	for _, o := range r.Outputs {
		roles[pathKey(o.Path)] = o.Role
	}
	for _, out := range job.Outputs {
		role, ok := roles[pathKey(out.Path)]
		var prod *core.StepProduct
		if ok {
			prod = mod.produce(role)
		}
		if prod == nil {
			prod = mod.produceByExt(out.Path)
			if prod != nil && !ok {
				role = prod.Role
			}
		}
		file := core.RunFile{Path: out.Path, Name: out.Name, Kind: out.Kind, Role: role, OutputID: out.ID}
		if file.Name == "" {
			file.Name = filepath.Base(out.Path)
		}
		if prod != nil {
			file.RoleLabel = prod.Label
			if prod.Kind != "" {
				file.Kind = prod.Kind
			}
		}
		if file.Kind == "" {
			file.Kind = core.KindForPath(out.Path)
		}
		res.Files = append(res.Files, file)
	}
	return res, nil
}

func pathKey(p string) string { return strings.ToLower(filepath.Clean(p)) }

func (mod *Module) produce(role string) *core.StepProduct {
	for i := range mod.m.Produces {
		if mod.m.Produces[i].Role == role {
			return &mod.m.Produces[i]
		}
	}
	return nil
}

func (mod *Module) produceByExt(path string) *core.StepProduct {
	ext := strings.ToLower(filepath.Ext(path))
	for i := range mod.m.Produces {
		if slices.Contains(mod.m.Produces[i].Exts, ext) {
			return &mod.m.Produces[i]
		}
	}
	return nil
}
