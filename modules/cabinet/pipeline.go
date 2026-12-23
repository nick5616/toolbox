package cabinet

import (
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
)

// Pipeline step "Run through an effect": one file at a time.

var _ core.Chainable = (*Module)(nil)

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

func decodeStep(raw json.RawMessage) (Options, error) {
	o := DefaultOptions()
	if len(raw) == 0 {
		return o, nil
	}
	if err := json.Unmarshal(raw, &o); err != nil {
		return o, core.ValidationError("Invalid options", nil).WithCause(err)
	}
	return o, nil
}

// presetName is what a slot's preset is called (the first one when unset).
func presetName(e EffectInfo, s Slot) string {
	i := slices.IndexFunc(e.Presets, func(p PresetInfo) bool { return p.ID == s.Preset || p.Name == s.Preset })
	switch {
	case i >= 0:
		return e.Presets[i].Name
	case len(s.Params) > 0 || len(e.Presets) == 0:
		return "your knobs"
	}
	return e.Presets[0].Name
}

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	parts := []string{}
	for i, s := range o.slots() {
		e, ok := effectInfo(s.Effect)
		if !ok {
			return core.StepInfo{}, core.ValidationError("Pick an effect", nil)
		}
		if _, err := params(e, s); err != nil {
			return core.StepInfo{}, err
		}
		if i == 0 {
			// A binding may fill the curves at run time.
			if !strings.Contains(o.CurvesJSON, "{") || strings.HasPrefix(strings.TrimSpace(o.CurvesJSON), "{") {
				if _, err := curves(e, o.CurvesJSON, 1); err != nil {
					return core.StepInfo{}, err
				}
			}
		}
		parts = append(parts, e.Name+" · "+presetName(e, s))
	}
	if strings.TrimSpace(o.CurvesJSON) != "" {
		parts = append(parts, "drawn knobs")
	}
	summary := strings.Join(parts, " · ")
	if summary == "" {
		return core.StepInfo{}, core.ValidationError("Every effect in that rack is switched off", nil)
	}
	return core.StepInfo{
		Accepts:  core.Accepts{Extensions: core.AudioExtensions},
		Produces: []core.StepProduct{{Role: "mix", Label: "Processed sound", Kind: core.KindAudio, Exts: []string{".wav"}}},
		Vars: []core.StepVar{
			{Name: "title", Label: "Take name"},
			{Name: "seconds", Label: "Length in seconds", Type: core.ValueNumber},
			{Name: "effect", Label: "Effect"},
		},
		Templates: []string{"/name"}, Warnings: []string{}, Secrets: []core.StepSecret{},
		Summary: summary,
	}, nil
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	items := req.Items
	if len(items) == 0 {
		items = []core.StepItem{req.Item}
	}
	var inputs []string
	vars := map[string]string{}
	for _, it := range items {
		for k, v := range it.Vars {
			vars[k] = v
		}
		for _, f := range it.Files {
			inputs = append(inputs, f.Path)
		}
	}
	if len(inputs) == 0 {
		return nil, nil
	}
	if m.cfg.Host != nil {
		if err := m.cfg.Host.HostError(); err != nil {
			return nil, err
		}
	}
	// {name} and {effect} are the job's to fill: it names each file.
	name := strings.NewReplacer("{name}", "\x01", "{effect}", "\x02").Replace(o.Name)
	name, _ = core.ExpandVars(name, vars, core.FileVars(core.RunFile{Path: inputs[0], Name: filepath.Base(inputs[0])}))
	o.Name = strings.NewReplacer("\x01", "{name}", "\x02", "{effect}").Replace(name)
	return []core.StepJob{{Inputs: inputs, Options: o}}, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r StepSummary
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, core.Errorf(core.CodeInternal, "Couldn't read what Cabinet made").WithCause(err)
		}
	}
	for _, o := range job.Outputs {
		res.Files = append(res.Files, core.RunFile{Path: o.Path, Name: o.Name, Kind: o.Kind, OutputID: o.ID, Role: "mix", RoleLabel: "Processed sound"})
	}
	if len(res.Files) > 0 {
		res.Vars["title"] = strings.TrimSuffix(res.Files[0].Name, filepath.Ext(res.Files[0].Name))
	}
	res.Vars["seconds"] = strconv.FormatFloat(r.Seconds, 'f', 0, 64)
	res.Vars["effect"] = r.Effect
	return res, nil
}

// StepSummary is the job's result.
type StepSummary struct {
	Seconds float64 `json:"seconds"`
	Effect  string  `json:"effect"`
}
