package cabinet

import (
	"context"
	"encoding/json"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/modules/arrangework"
)

// ModuleID is the module's ID; OutputSubdir is where its files go.
const (
	ModuleID     = "cabinet"
	OutputSubdir = "Cabinet"
)

// Config wires the module (wiring_music_cabinet.go).
type Config struct {
	Store       core.ProjectStore
	ProjectsDir string // <support>/projects
	StateDir    string // <support>/arrange
	Work        *arrangework.Module
	Host        arrange.AudioHost
	Resolve     func(ctx context.Context, depID string) (string, error)
	Jobs        *core.Jobs
	Outputs     core.OutputStore
	Lineage     core.LineageStore
	Emitter     core.Emitter
	LibraryDir  func() string
	Text        core.TextGenerator // optional (Ask)
}

// Module implements core.Module and core.Chainable.
type Module struct {
	cfg Config
	rec recorder
}

// New builds the module.
func New(cfg Config) *Module {
	return &Module{cfg: cfg}
}

// Register adds the module to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Cabinet", Icon: "gem", Category: core.CategoryAudio,
		Tagline:      "Seven strange worlds you touch to change a sound",
		Description:  "Playable effects where the picture is the main control: crystals that ring in tune, a hole in time, weather, two prints out of register, a box of lasers, something in a well, and a shaft with no far side.",
		Status:       core.StatusReady,
		Accepts:      core.Accepts{Extensions: core.AudioExtensions},
		OutputSubdir: OutputSubdir, Order: 104, MaxConcurrent: 1,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	_, err := core.DecodeOptionsJSON[Options](options)
	return err
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error { return m.run(ctx, job) }
