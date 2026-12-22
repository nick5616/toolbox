package jam

import (
	"context"
	"encoding/json"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/projectdocs"
	"toolbox/modules/arrangework"
)

// ModuleID is the module's ID; OutputSubdir is where its files go.
const (
	ModuleID     = "jam"
	OutputSubdir = "Jams"
)

// Config wires the module (wiring_music_jam.go).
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
	cfg     Config
	docs    *projectdocs.Docs
	rec     recorder
	exports uploads
}

// New builds the module.
func New(cfg Config) *Module {
	return &Module{cfg: cfg, docs: &projectdocs.Docs{Store: cfg.Store, Root: cfg.ProjectsDir, Kind: core.ProjectJam, Summarize: summarize}}
}

// Register adds the module to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Docs gives read access to the projects.
func (m *Module) Docs() *projectdocs.Docs { return m.docs }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Jam", Icon: "hand", Category: core.CategoryAudio,
		Tagline:      "Put your hands on the sound and keep every move",
		Description:  "A live stage for stems: decks, bends and instruments from the deep end. It records from the first touch, then turns the performance into a map of moves you can edit and play again.",
		Status:       core.StatusReady,
		Accepts:      core.Accepts{Extensions: core.AudioExtensions},
		OutputSubdir: OutputSubdir, Order: 103, MaxConcurrent: 1,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	_, err := core.DecodeOptionsJSON[Options](options)
	return err
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error { return m.run(ctx, job) }
