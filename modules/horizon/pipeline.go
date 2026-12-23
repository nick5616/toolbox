package horizon

import (
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/modules/loopkit/material"
)

// Pipeline step "Grow a path": the whole folder becomes one piece.

var _ core.Chainable = (*Module)(nil)

var (
	stepShapes   = []string{"rise", "wave", "flat", "valley", "cliff", "drawn", "ghost"}
	stepForms    = []string{"", "edm", "pop"}
	stepFinishes = []string{"clean", "club", "hyperpop"}
)

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// decodeStep reads step options over the defaults.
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

// parseStroke reads heights ("0.2 0.6 0.9") into 2..32 values of 0..1.
func parseStroke(s string) ([]float64, error) {
	f := strings.FieldsFunc(s, func(r rune) bool { return r == ' ' || r == ',' || r == ';' })
	if len(f) < 2 || len(f) > 32 {
		return nil, core.ValidationError("A drawn horizon needs 2 to 32 heights between 0 and 1", nil)
	}
	out := make([]float64, len(f))
	for i, v := range f {
		x, err := strconv.ParseFloat(v, 64)
		if err != nil || x < 0 || x > 1 {
			return nil, core.ValidationError("A drawn horizon needs 2 to 32 heights between 0 and 1", nil)
		}
		out[i] = x
	}
	return out, nil
}

func checkStep(o Options) error {
	switch {
	case o.Form == "" && !slices.Contains(stepShapes, o.Shape):
		return core.ValidationError("Pick a shape", nil)
	case !slices.Contains(stepForms, o.Form):
		return core.ValidationError("Pick a form", nil)
	case o.Finish != "" && !slices.Contains(stepFinishes, o.Finish):
		return core.ValidationError("Pick a finish", nil)
	case o.Bars < 0 || o.Bars > maxBars:
		return core.ValidationError("The length can be up to 512 bars", nil)
	case o.TempoBPM < 0 || o.TempoBPM > 400:
		return core.ValidationError("That tempo is out of range", nil)
	case o.Pick < 0 || o.Pick > 32:
		return core.ValidationError("Pick between 0 (all) and 32 sounds", nil)
	}
	if o.Form == "" && o.Shape == "drawn" {
		_, err := parseStroke(o.Stroke)
		return err
	}
	return nil
}

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	if err := checkStep(o); err != nil {
		return core.StepInfo{}, err
	}
	products := []core.StepProduct{
		{Role: "mix", Label: "Mix", Kind: core.KindAudio, Exts: []string{".wav"}},
		{Role: "unmastered", Label: "Unmastered mix", Kind: core.KindAudio, Exts: []string{".wav"}},
	}
	if o.Stems {
		products = append(products, core.StepProduct{Role: "stem", Label: "Stems", Kind: core.KindAudio, Exts: []string{".wav"}, Many: true})
	}
	if o.Form == "pop" {
		products = append(products, core.StepProduct{Role: "hook", Label: "20-second hook", Kind: core.KindAudio, Exts: []string{".wav"}})
	}
	products = append(products, core.StepProduct{Role: "sheet", Label: "Session sheet", Exts: []string{".json", ".txt"}, Many: true})
	if o.Scroll {
		products = append(products, core.StepProduct{Role: "picture", Label: "Scroll picture", Kind: core.KindImage, Exts: []string{".png"}})
	}
	what := map[string]string{"edm": "EDM remix, two drops", "pop": "Pop banger, three returns"}[o.Form]
	if what == "" {
		what = "Grow a " + o.Shape + " path"
	}
	parts := []string{what, o.Finish}
	if o.Twin {
		parts = append(parts, "plus its twin")
	}
	if o.Pick > 0 {
		parts = append(parts, "best "+strconv.Itoa(o.Pick))
	}
	return core.StepInfo{
		Accepts:  core.Accepts{Extensions: core.AudioExtensions},
		Produces: products,
		Vars: []core.StepVar{
			{Name: "title", Label: "Piece name"},
			{Name: "bpm", Label: "Tempo", Type: core.ValueNumber},
			{Name: "key", Label: "Key"},
			{Name: "seconds", Label: "Length in seconds", Type: core.ValueNumber},
			{Name: "bars", Label: "Length in bars", Type: core.ValueNumber},
		},
		Together:  true,
		Templates: []string{"/name"}, Warnings: []string{}, Secrets: []core.StepSecret{},
		Summary: strings.Join(parts, " · "),
	}, nil
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	o.Action = "grow"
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
		return nil, core.ValidationError("There are no sounds to grow from", nil)
	}
	if m.cfg.Host != nil {
		if err := m.cfg.Host.HostError(); err != nil {
			return nil, err
		}
	}
	if o.Name == "{name}" && len(inputs) > 1 {
		o.Name = material.PieceName(inputs)
	}
	name, _ := core.ExpandVars(o.Name, vars, core.FileVars(core.RunFile{Path: inputs[0], Name: filepath.Base(inputs[0])}))
	o.Name = strings.TrimSpace(name)
	return []core.StepJob{{Inputs: inputs, Options: o}}, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r StepSummary
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, core.Errorf(core.CodeInternal, "Couldn't read what Horizon made").WithCause(err)
		}
	}
	labels := map[string]string{"mix": "Mix", "unmastered": "Unmastered mix", "stem": "Stem", "sheet": "Session sheet", "midi": "MIDI", "hook": "Hook", "picture": "Picture"}
	for _, o := range job.Outputs {
		role, ok := r.Roles[o.Path]
		if !ok {
			role = "mix"
		}
		res.Files = append(res.Files, core.RunFile{Path: o.Path, Name: o.Name, Kind: o.Kind, OutputID: o.ID, Role: role, RoleLabel: labels[role]})
	}
	res.Vars["title"], res.Vars["key"] = r.Title, r.Key
	res.Vars["bpm"] = strconv.FormatFloat(r.BPM, 'f', -1, 64)
	res.Vars["seconds"] = strconv.FormatFloat(r.Seconds, 'f', 0, 64)
	res.Vars["bars"] = strconv.FormatFloat(r.Bars, 'f', -1, 64)
	return res, nil
}
