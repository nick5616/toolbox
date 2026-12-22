package cabinet

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"

	"toolbox/core"
)

// Pipeline step "Run through an effect": one file at a time.

var _ core.Chainable = (*Module)(nil)

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	if _, err := core.DecodeOptionsJSON[Options](options); err != nil {
		return core.StepInfo{}, err
	}
	return core.StepInfo{
		Accepts:   core.Accepts{Extensions: core.AudioExtensions},
		Produces:  []core.StepProduct{{Role: "mix", Label: "Mix", Kind: core.KindAudio, Exts: []string{".wav"}}},
		Vars:      []core.StepVar{},
		Templates: []string{"/name"}, Warnings: []string{}, Secrets: []core.StepSecret{},
		Summary: "Run through an effect",
	}, nil
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := core.DecodeOptionsJSON[Options](req.Options)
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
	o.Name, _ = core.ExpandVars(o.Name, vars, core.FileVars(core.RunFile{Path: inputs[0], Name: filepath.Base(inputs[0])}), map[string]string{"effect": EffectNames[o.Effect]})
	return []core.StepJob{{Inputs: inputs, Options: o}}, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	for _, o := range job.Outputs {
		role, label := "mix", "Mix"
		if strings.Contains(filepath.ToSlash(o.Path), "/Stems/") {
			role, label = "stem", "Stem"
		}
		res.Files = append(res.Files, core.RunFile{Path: o.Path, Name: o.Name, Role: role, RoleLabel: label})
	}
	return res, nil
}
