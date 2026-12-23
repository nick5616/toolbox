package horizon

import (
	"context"
	"encoding/json"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/taste"
	"toolbox/core/projectdocs"
	"toolbox/core/sidecar"
	"toolbox/modules/arrangework"
)

// ModuleID is the module's ID; OutputSubdir is where its files go.
const (
	ModuleID     = "horizon"
	OutputSubdir = "Horizon"
)

// Config wires the module (wiring_music_horizon.go).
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
	Taste       *taste.Store       // optional
}

// Module implements core.Module and core.Chainable.
type Module struct {
	cfg  Config
	docs *projectdocs.Docs
}

// New builds the module.
func New(cfg Config) *Module {
	return &Module{cfg: cfg, docs: &projectdocs.Docs{Store: cfg.Store, Root: cfg.ProjectsDir, Kind: core.ProjectHorizon, Summarize: summarize}}
}

// Register adds the module to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Docs gives read access to the projects.
func (m *Module) Docs() *projectdocs.Docs { return m.docs }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Horizon", Icon: "mountain", Category: core.CategoryAudio,
		Tagline:      "Paint a whole song as one long landscape",
		Description:  "Arrange your own sounds into a song you can see all at once. Pin the moment you love, draw the horizon, choose what happens next, and let each part grow from one lonely note to completely overgrown.",
		Status:       core.StatusReady,
		Accepts:      core.Accepts{Extensions: core.AudioExtensions},
		Requires:     []string{sidecar.DepID, "ffmpeg"},
		OutputSubdir: OutputSubdir, Order: 101, MaxConcurrent: 1,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	_, err := core.DecodeOptionsJSON[Options](options)
	return err
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error { return m.run(ctx, job) }
