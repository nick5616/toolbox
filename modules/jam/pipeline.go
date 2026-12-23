package jam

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

// Pipeline step "Replay a performance": the stems take the channels, and either
// a saved (or ready-made) set of moves is played on them, or they are set out
// on the stage as a new Jam with hot cues where the sections start.

var _ core.Chainable = (*Module)(nil)

var jamExts = append(slices.Clone(core.AudioExtensions), ".json")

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

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	vars := []core.StepVar{
		{Name: "title", Label: "Take name"},
		{Name: "bpm", Label: "Tempo", Type: core.ValueNumber},
		{Name: "seconds", Label: "Length in seconds", Type: core.ValueNumber},
	}
	info := core.StepInfo{
		Accepts: core.Accepts{Extensions: jamExts}, Vars: vars, Together: true,
		Templates: []string{"/name"}, Warnings: []string{}, Secrets: []core.StepSecret{},
	}
	switch o.Action {
	case "stage":
		info.Produces = []core.StepProduct{{Role: "cues", Label: "Hot cue list", Exts: []string{".txt"}}}
		info.Summary = "Set the stage in Jam, with hot cues"
	case "replay":
		if o.Moves != "" && !slices.Contains(houseNames, o.Moves) {
			return core.StepInfo{}, core.ValidationError("Pick a set of moves", nil)
		}
		info.Produces = []core.StepProduct{{Role: "mix", Label: "Mix", Kind: core.KindAudio, Exts: []string{".wav"}}}
		if o.Stems {
			info.Produces = append(info.Produces, core.StepProduct{Role: "stem", Label: "Stems", Kind: core.KindAudio, Exts: []string{".wav"}, Many: true})
		}
		switch {
		case o.Moves != "":
			info.Summary = "Play “" + houseLabels[o.Moves] + "” on these sounds"
		case o.Session != "":
			info.Summary = "Replay a saved performance"
		default:
			info.Summary = "Replay your latest performance"
		}
	default:
		return core.StepInfo{}, core.ValidationError("Choose replay or stage", nil)
	}
	return info, nil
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
			// A hot cue list reads the session sheet; every other .json is left alone.
			if strings.EqualFold(filepath.Ext(f.Path), ".json") && o.Action != "stage" {
				continue
			}
			inputs = append(inputs, f.Path)
		}
	}
	if len(inputs) == 0 {
		return nil, core.ValidationError("There are no sounds to play on", nil)
	}
	if o.Action == "replay" && m.cfg.Host != nil {
		if err := m.cfg.Host.HostError(); err != nil {
			return nil, err
		}
	}
	first := inputs[0]
	if o.Name == "{name}" && len(inputs) > 1 {
		o.Name = material.PieceName(inputs)
	}
	name, _ := core.ExpandVars(o.Name, vars, core.FileVars(core.RunFile{Path: first, Name: filepath.Base(first)}))
	o.Name = strings.TrimSpace(name)
	return []core.StepJob{{Inputs: inputs, Options: o}}, nil
}

// StepSummary is the job's result.
type StepSummary struct {
	Title   string            `json:"title"`
	BPM     float64           `json:"bpm"`
	Seconds float64           `json:"seconds"`
	Project string            `json:"project"`
	Roles   map[string]string `json:"roles"` // output path → role
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r StepSummary
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, core.Errorf(core.CodeInternal, "Couldn't read what Jam made").WithCause(err)
		}
	}
	labels := map[string]string{"mix": "Mix", "stem": "Stem", "cues": "Hot cue list"}
	for _, o := range job.Outputs {
		role, ok := r.Roles[o.Path]
		if !ok {
			role = "mix"
		}
		res.Files = append(res.Files, core.RunFile{Path: o.Path, Name: o.Name, Kind: o.Kind, OutputID: o.ID, Role: role, RoleLabel: labels[role]})
	}
	res.Vars["title"] = r.Title
	res.Vars["bpm"] = strconv.FormatFloat(r.BPM, 'f', -1, 64)
	res.Vars["seconds"] = strconv.FormatFloat(r.Seconds, 'f', 0, 64)
	return res, nil
}
