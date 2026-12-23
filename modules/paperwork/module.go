// Package paperwork is the "Print and fold" pipeline step: sounds come in and a
// PDF goes out that is meant to be printed, cut and folded: a poster of how a
// track works, a music box strip, a deck of arrangement cards, a field guide, a
// record sleeve or a postcard. It has no screen.
package paperwork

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

// ModuleID is the step's ID; OutputSubdir is where its sheets go.
const (
	ModuleID     = "print-fold"
	OutputSubdir = "Print and Fold"
)

// Options are the step's.
type Options struct {
	Kind  string `json:"kind"` // map | musicbox | cards | guide | sleeve | postcard
	Title string `json:"title"`
	To    string `json:"to"`
	Note  string `json:"note"`
	Bars  int    `json:"bars"` // musicbox: how much tune to punch
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Kind: "map", Title: "{name}", Bars: 16}
}

var kinds = []string{"map", "musicbox", "cards", "guide", "sleeve", "postcard"}

var kindSays = map[string]string{
	"map": "A poster of how the track works", "musicbox": "A punch strip for a 15-note music box",
	"cards": "A deck of arrangement cards", "guide": "A folded field guide to your sounds",
	"sleeve": "A record sleeve to fold", "postcard": "Two postcards",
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

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Print and fold", Icon: "book-open", Category: core.CategoryAudio,
		Tagline:      "Posters, music box strips, card decks and sleeves made from sound",
		Status:       core.StatusReady,
		Accepts:      core.Accepts{Extensions: material.Exts},
		OutputSubdir: OutputSubdir, Order: 107, MaxConcurrent: 1, Hidden: true, HiddenStep: true,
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
		return o, core.ValidationError("Pick what to print", nil)
	case o.Bars < 4 || o.Bars > 64:
		return o, core.ValidationError("Punch 4 to 64 bars of tune", nil)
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
	return core.StepInfo{
		Accepts:  core.Accepts{Extensions: material.Exts},
		Produces: []core.StepProduct{{Role: "print", Label: "Sheet to print", Kind: core.KindDocument, Exts: []string{".pdf"}}},
		Vars: []core.StepVar{
			{Name: "title", Label: "Title"},
			{Name: "pages", Label: "Pages", Type: core.ValueNumber},
		},
		Together: true, Templates: []string{"/title", "/to", "/note"}, Warnings: []string{}, Secrets: []core.StepSecret{},
		Summary: kindSays[o.Kind],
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
		return nil, core.ValidationError("There's nothing to print from", nil)
	}
	file := core.FileVars(core.RunFile{Path: inputs[0], Name: filepath.Base(inputs[0])})
	if len(inputs) > 1 {
		file["name"] = material.PieceName(inputs)
	}
	for _, p := range []*string{&o.Title, &o.To, &o.Note} {
		v, _ := core.ExpandVars(*p, vars, file)
		*p = strings.TrimSpace(v)
	}
	return []core.StepJob{{Inputs: inputs, Options: o}}, nil
}

// Summary is the job's result.
type Summary struct {
	Title string `json:"title"`
	Pages int    `json:"pages"`
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r Summary
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, core.Errorf(core.CodeInternal, "Couldn't read the sheet").WithCause(err)
		}
	}
	for _, o := range job.Outputs {
		res.Files = append(res.Files, core.RunFile{Path: o.Path, Name: o.Name, Kind: o.Kind, OutputID: o.ID, Role: "print", RoleLabel: "Sheet to print"})
	}
	res.Vars["title"] = r.Title
	res.Vars["pages"] = strconv.Itoa(r.Pages)
	return res, nil
}
