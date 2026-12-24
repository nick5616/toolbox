package overprint

import (
	"context"
	"encoding/json"
	"sync"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/taste"
	"toolbox/core/deps"
	"toolbox/core/projectdocs"
	"toolbox/core/sidecar"
	"toolbox/modules/arrangework"
)

// ModuleID is the module's ID; OutputSubdir is where its files go.
const (
	ModuleID     = "overprint"
	OutputSubdir = "Overprint"
)

// Config wires the module (wiring_music_overprint.go).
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
	// listening jobs the pipeline step has queued, by run cell.
	listenMu  sync.Mutex
	listening map[string][]string
	// sung are the words of voices that have been read, by path.
	sung sync.Map
}

// New builds the module.
func New(cfg Config) *Module {
	return &Module{cfg: cfg, docs: &projectdocs.Docs{Store: cfg.Store, Root: cfg.ProjectsDir, Kind: core.ProjectOverprint, Summarize: summarize}}
}

// Register adds the module to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Docs gives read access to the projects.
func (m *Module) Docs() *projectdocs.Docs { return m.docs }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Overprint", Icon: "blend", Category: core.CategoryAudio,
		Tagline:      "Print songs on top of each other and breed the results",
		Description:  "Remix or mash up any number of songs, each one an ink printed over the others. Find the places where they already know each other, add twists, hang nine prints on the wall and breed them.",
		Status:       core.StatusReady,
		Requires:     []string{sidecar.DepID, deps.FFmpeg, deps.RubberBand},
		Accepts:      core.Accepts{Extensions: core.AudioExtensions},
		OutputSubdir: OutputSubdir, Order: 102, MaxConcurrent: 1,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	_, err := core.DecodeOptionsJSON[Options](options)
	return err
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error { return m.run(ctx, job) }
