// Package loopkit is the "Cut a loop kit" pipeline step: sounds come in as
// songs, stems or one recording and leave as loops that start on the bar, with
// a cue sheet. It has no screen of its own.
package loopkit

import (
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/modules/arrangework"
	"toolbox/modules/loopkit/material"
)

// ModuleID is the step's ID; OutputSubdir is where its kits go.
const (
	ModuleID     = "loop-kit"
	OutputSubdir = "Loop Kits"
)

// Options are the step's.
type Options struct {
	// Kind: "cells" (every part cut into loops), "layers" (calm, tense and
	// danger that swap on the bar) or "onesound" (a whole kit from one recording).
	Kind     string  `json:"kind"`
	Bars     int     `json:"bars"`     // the length of each loop
	PerPart  int     `json:"perPart"`  // cells: at most this many loops of each part
	TempoBPM float64 `json:"tempoBpm"` // 0 = from the sounds (100 for one sound)
	Seed     int64   `json:"seed"`
	Name     string  `json:"name"`
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Kind: "cells", Bars: 4, PerPart: 4, Seed: 1, Name: "{name}"}
}

// Config wires the module.
type Config struct {
	Work       *arrangework.Module
	LibraryDir func() string
}

// Module implements core.Module and core.Chainable.
type Module struct{ cfg Config }

// New builds the module.
func New(cfg Config) *Module { return &Module{cfg: cfg} }

// Register adds the module to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

var _ core.Chainable = (*Module)(nil)

var kinds = []string{"cells", "layers", "onesound"}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Cut a loop kit", Icon: "scissors", Category: core.CategoryAudio,
		Tagline:      "Loops on the bar, game layers, or a whole kit from one sound",
		Status:       core.StatusReady,
		Accepts:      core.Accepts{Extensions: material.Exts},
		Requires:     []string{"ffmpeg"},
		OutputSubdir: OutputSubdir, Order: 105, MaxConcurrent: 1, Hidden: true, HiddenStep: true,
	}
}

func decode(raw json.RawMessage) (Options, error) {
	o := DefaultOptions()
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &o); err != nil {
			return o, core.ValidationError("Invalid options", nil).WithCause(err)
		}
	}
	switch {
	case !slices.Contains(kinds, o.Kind):
		return o, core.ValidationError("Pick what kind of kit", nil)
	case o.Bars < 1 || o.Bars > 32:
		return o, core.ValidationError("A loop can be 1 to 32 bars", nil)
	case o.PerPart < 1 || o.PerPart > 16:
		return o, core.ValidationError("Keep 1 to 16 loops of each part", nil)
	case o.TempoBPM != 0 && (o.TempoBPM < 40 || o.TempoBPM > 240):
		return o, core.ValidationError("The tempo can be 40 to 240 BPM", nil)
	}
	return o, nil
}

// Validate implements core.Module.
func (m *Module) Validate(_ []string, options json.RawMessage) error {
	_, err := decode(options)
	return err
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decode(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	wav := []string{".wav"}
	products := []core.StepProduct{{Role: "loop", Label: "Loops", Kind: core.KindAudio, Exts: wav, Many: true}}
	summary := strconv.Itoa(o.Bars) + "-bar loops of every part"
	switch o.Kind {
	case "layers":
		summary = "Calm, tense and danger layers, " + strconv.Itoa(o.Bars) + " bars"
	case "onesound":
		summary = "A whole kit from one sound"
		products = append(products, core.StepProduct{Role: "hit", Label: "Hits", Kind: core.KindAudio, Exts: wav, Many: true})
	}
	products = append(products, core.StepProduct{Role: "sheet", Label: "Cue sheet", Exts: []string{".json", ".txt"}, Many: true})
	return core.StepInfo{
		Accepts: core.Accepts{Extensions: material.Exts}, Produces: products, Together: true, Summary: summary,
		Vars: []core.StepVar{
			{Name: "title", Label: "Kit name"},
			{Name: "bpm", Label: "Tempo", Type: core.ValueNumber},
			{Name: "key", Label: "Key"},
			{Name: "count", Label: "How many sounds", Type: core.ValueNumber},
		},
		Templates: []string{"/name"}, Warnings: []string{}, Secrets: []core.StepSecret{},
	}, nil
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decode(req.Options)
	if err != nil {
		return nil, err
	}
	items := material.StepItems(req)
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
		return nil, core.ValidationError("There are no sounds to cut", nil)
	}
	file := core.FileVars(core.RunFile{Path: inputs[0], Name: filepath.Base(inputs[0])})
	if len(inputs) > 1 {
		file["name"] = material.PieceName(inputs)
	}
	name, _ := core.ExpandVars(o.Name, vars, file)
	o.Name = strings.TrimSpace(name)
	return []core.StepJob{{Inputs: inputs, Options: o}}, nil
}

// Summary is the job's result.
type Summary struct {
	Title string            `json:"title"`
	BPM   float64           `json:"bpm"`
	Key   string            `json:"key"`
	Count int               `json:"count"`
	Dir   string            `json:"dir"`
	Roles map[string]string `json:"roles"` // output path → role
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r Summary
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, core.Errorf(core.CodeInternal, "Couldn't read the kit").WithCause(err)
		}
	}
	labels := map[string]string{"loop": "Loop", "hit": "Hit", "sheet": "Cue sheet"}
	for _, o := range job.Outputs {
		role := r.Roles[o.Path]
		res.Files = append(res.Files, core.RunFile{Path: o.Path, Name: o.Name, Kind: o.Kind, OutputID: o.ID, Role: role, RoleLabel: labels[role]})
	}
	res.Vars["title"], res.Vars["key"] = r.Title, r.Key
	res.Vars["bpm"] = strconv.FormatFloat(r.BPM, 'f', -1, 64)
	res.Vars["count"] = strconv.Itoa(r.Count)
	return res, nil
}
