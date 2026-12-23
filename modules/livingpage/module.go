// Package livingpage is the "Make a living page" pipeline step: sounds become
// one offline web page that plays them by rules (never the same twice, a little
// more each day, by the hour, as a kit, as a card table). The page loads
// nothing from the internet and is small enough to email. It has no screen.
package livingpage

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

// ModuleID is the step's ID; OutputSubdir is where its pages go.
const (
	ModuleID     = "living-page"
	OutputSubdir = "Living Pages"
)

// Options are the step's.
type Options struct {
	// Mode is how the page plays: living | slow | hour | twin | game | toy | table.
	Mode  string  `json:"mode"`
	Title string  `json:"title"`
	To    string  `json:"to"`   // slow: who it is for
	Note  string  `json:"note"` // slow: the message; toy: what it was made from
	Days  int     `json:"days"` // slow: how many days it takes to open
	Seed  int64   `json:"seed"`
	MaxMB float64 `json:"maxMb"` // the sound inside is squeezed to about this
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Mode: "living", Title: "{name}", Days: 7, Seed: 1, MaxMB: 6}
}

var modes = []string{"living", "slow", "hour", "twin", "game", "toy", "table"}

var modeSays = map[string]string{
	"living": "Never plays the same way twice", "slow": "Opens a little each day", "hour": "Changes with the time of day",
	"twin": "Two pieces, one slider", "game": "Calm, tense and danger on buttons", "toy": "A kit you can play", "table": "Arrangement solitaire",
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
		ID: ModuleID, Name: "Make a living page", Icon: "sparkles", Category: core.CategoryAudio,
		Tagline:      "One offline web page that plays your sounds by rules",
		Status:       core.StatusReady,
		Accepts:      core.Accepts{Extensions: material.Exts},
		Requires:     []string{"ffmpeg"},
		OutputSubdir: OutputSubdir, Order: 106, MaxConcurrent: 1, Hidden: true, HiddenStep: true,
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
	case !slices.Contains(modes, o.Mode):
		return o, core.ValidationError("Pick how the page plays", nil)
	case o.Days < 2 || o.Days > 60:
		return o, core.ValidationError("A page can take 2 to 60 days to open", nil)
	case o.MaxMB < 1 || o.MaxMB > 40:
		return o, core.ValidationError("Keep the page between 1 and 40 MB", nil)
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
		Produces: []core.StepProduct{{Role: "page", Label: "Web page", Exts: []string{".html"}}},
		Vars: []core.StepVar{
			{Name: "title", Label: "Page title"},
			{Name: "size_mb", Label: "Size in MB", Type: core.ValueNumber},
		},
		Together: true, Templates: []string{"/title", "/to", "/note"}, Warnings: []string{}, Secrets: []core.StepSecret{},
		Summary: modeSays[o.Mode],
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
		return nil, core.ValidationError("There are no sounds for the page", nil)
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
	Title string  `json:"title"`
	MB    float64 `json:"mb"`
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r Summary
	if job.ResultJSON != "" {
		if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
			return res, core.Errorf(core.CodeInternal, "Couldn't read the page").WithCause(err)
		}
	}
	for _, o := range job.Outputs {
		res.Files = append(res.Files, core.RunFile{Path: o.Path, Name: o.Name, Kind: o.Kind, OutputID: o.ID, Role: "page", RoleLabel: "Web page"})
	}
	res.Vars["title"] = r.Title
	res.Vars["size_mb"] = strconv.FormatFloat(r.MB, 'f', 1, 64)
	return res, nil
}
