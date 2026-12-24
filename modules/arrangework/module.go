// Package arrangework is the hidden, quiet module that does Horizon's,
// Overprint's, Jam's and Cabinet's background work (Phase 29): analysing
// files, growing Bloom stages, warping and preview renders. Each action lives
// in its own file and registers itself, so packages never edit this one.
package arrangework

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
	"toolbox/core/sidecar"
)

// ModuleID is the hidden module's ID.
const ModuleID = "arrange-work"

// Options choose the action; Data is the action's own JSON.
type Options struct {
	Action string          `json:"action"`
	Data   json.RawMessage `json:"data"`
}

// Config wires the module (wiring_music.go).
type Config struct {
	Engine    sidecar.Caller
	Host      arrange.AudioHost
	Resolve   func(ctx context.Context, depID string) (string, error)
	CacheDir  string // <support>/cache/arrange
	ModelsDir string
	StateDir  string // "" remembers no song folders (tests)
	Jobs      *core.Jobs
	Emitter   core.Emitter
	// Outputs and Lineage say what a file was made from (nil = unknown).
	Outputs OutputFinder
	Lineage core.LineageStore
	// Saved finds a move saved from Jam (nil = none); set by the Jam wiring.
	Saved func(ref string) (render.Saved, bool)
}

// Action is one kind of work.
type Action struct {
	// Validate checks the inputs and data at submit (nil = anything).
	Validate func(m *Module, inputs []string, data json.RawMessage) error
	Run      func(ctx context.Context, m *Module, job *core.JobContext, data json.RawMessage) error
	Title    string
}

var actions = map[string]Action{}

// registerAction is called from init() in each action's file.
func registerAction(name string, a Action) {
	if _, dup := actions[name]; dup {
		panic("duplicate arrange action " + name)
	}
	actions[name] = a
}

// Module implements core.Module.
type Module struct{ Cfg Config }

// New builds the module.
func New(cfg Config) *Module { return &Module{Cfg: cfg} }

// Register adds it to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Music work", Icon: "audio-lines", Category: core.CategoryAudio,
		Tagline: "Listens to and prepares sounds for the music tools", Status: core.StatusReady,
		Accepts: core.Accepts{Any: true}, Hidden: true, Quiet: true, NotAStep: true, Interactive: true, Beside: true, MaxConcurrent: 8, Order: 999,
	}
}

func (m *Module) action(raw json.RawMessage) (Action, Options, error) {
	o, err := core.DecodeOptionsJSON[Options](raw)
	if err != nil {
		return Action{}, o, err
	}
	a, ok := actions[o.Action]
	if !ok {
		return Action{}, o, core.ValidationError(fmt.Sprintf("Unknown music work %q", o.Action), nil)
	}
	return a, o, nil
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	a, o, err := m.action(options)
	if err != nil {
		return err
	}
	for _, in := range inputs {
		if !filepath.IsAbs(in) {
			return core.ValidationError("Files must have absolute paths", nil)
		}
	}
	if a.Validate != nil {
		return a.Validate(m, inputs, o.Data)
	}
	return nil
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	a, o, err := m.action(job.Options)
	if err != nil {
		return err
	}
	if a.Title != "" {
		job.SetTitle(a.Title)
	}
	return a.Run(ctx, m, job, o.Data)
}

// Submit queues an action.
func (m *Module) Submit(inputs []string, action string, data any) ([]core.Job, error) {
	raw, err := json.Marshal(data)
	if err != nil {
		return nil, fmt.Errorf("encode %s: %w", action, err)
	}
	opts, err := json.Marshal(Options{Action: action, Data: raw})
	if err != nil {
		return nil, fmt.Errorf("encode %s: %w", action, err)
	}
	return m.Cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(opts))
}
