// Package picks is Picks (Phase 23 SPEC §1.3, §4.4): choose exactly N
// pictures for a photographer to edit. Sessions are projectdocs of kind
// "picks"; a hidden quiet module ("picks-analyze") computes quality and
// groups, and the "picks" module exports the list, a picks sheet PDF and
// optional copies. Picks never modifies a picture.
package picks

import (
	"context"
	"encoding/json"
	"sync"

	"toolbox/core"
	"toolbox/core/projectdocs"
)

// Module IDs.
const (
	ModuleID        = "picks"
	AnalyzeModuleID = "picks-analyze"
	OutputSubdir    = "Picks"
)

// Deps are the module's collaborators (wired in main.go).
type Deps struct {
	Store       core.ProjectStore
	ProjectsDir string // <support>/projects
	// Embed returns one unit-length image vector per path (SigLIP 2, from the
	// Smart search index when indexed, else computed). Nil, or EmbedReady
	// false, means grouping uses the look only.
	Embed      func(ctx context.Context, paths []string) ([][]float32, error)
	EmbedReady func() bool
	// Faces returns face boxes (normalised 0..1) in one picture. Nil, or
	// FacesReady false, means focus is measured on the centre.
	Faces      func(ctx context.Context, path string) ([]Rect, error)
	FacesReady func() bool
}

// Module implements core.Module (the export job) and core.Chainable.
type Module struct {
	d    Deps
	docs *projectdocs.Docs
	// mu serialises read-modify-write of documents (the analysis job and the
	// UI's saves merge, never overwrite each other's fields).
	mu sync.Mutex
	// jobs lets pipeline steps submit the analysis (set by NewService).
	jobs *core.Jobs
	// analysed holds sessions whose analysis this run already submitted
	// (guarded by mu).
	analysed map[string]bool
	// links caches which session belongs to which pipeline cell.
	links sync.Map
}

// New builds the module.
func New(d Deps) *Module {
	m := &Module{d: d}
	m.docs = &projectdocs.Docs{Store: d.Store, Root: d.ProjectsDir, Kind: core.ProjectPicks, Summarize: summarize, Loses: loses}
	return m
}

// summarize fills ProjectInfo.Items/Missing for listings.
func summarize(data string) (items, missing int) {
	var d Doc
	if json.Unmarshal([]byte(data), &d) != nil {
		return 0, 0
	}
	paths := make([]string, 0, len(d.Items))
	for _, it := range d.Items {
		paths = append(paths, it.Path)
	}
	return len(d.Items), projectdocs.MissingPaths(paths...)
}

// Register adds the export module and the analysis companion.
func Register(reg *core.Registry, m *Module) error {
	if err := reg.Register(m); err != nil {
		return err
	}
	return reg.Register(&analyzeModule{m: m})
}

// Accepts lists the picture extensions a session takes.
func Accepts() []string {
	return []string{".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp", ".gif", ".heic", ".heif"}
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Picks", Icon: "check-check", Category: core.CategoryImage,
		Tagline:     "Choose the N photos you want edited",
		Description: "Go through a shoot by setup, rate and compare look-alikes side by side, narrow down to exactly the number your package includes, add a note for each, and export the list of camera file names for your photographer.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Extensions: Accepts()},
		Order:       148, OutputSubdir: OutputSubdir, MaxInputs: MaxItems, MaxConcurrent: 1,
		Interactive: true,
		Parts:       []string{"upscaler"}, // "Upscale picks" (docs/specs/picks-free.md §8)
	}
}

// Validate implements core.Module (export jobs take no inputs; the session
// names the pictures).
func (m *Module) Validate(_ []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[ExportOptions](options)
	if err != nil {
		return err
	}
	return o.Validate()
}

// Run implements core.Module: the export.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[ExportOptions](job)
	if err != nil {
		return err
	}
	return m.export(ctx, job, o)
}

// analyzeModule computes quality and groups for a session (hidden, quiet).
type analyzeModule struct{ m *Module }

func (a *analyzeModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: AnalyzeModuleID, Name: "Picks analysis", Icon: "check-check", Category: core.CategoryImage,
		Status: core.StatusReady, Hidden: true, Quiet: true, Interactive: true, NotAStep: true,
		Accepts: core.Accepts{Any: true}, MaxConcurrent: 1,
	}
}

func (a *analyzeModule) Validate(_ []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[AnalyzeOptions](options)
	if err != nil {
		return err
	}
	if o.ProjectID == "" {
		return core.ValidationError("No session to analyse", nil)
	}
	return nil
}

func (a *analyzeModule) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[AnalyzeOptions](job)
	if err != nil {
		return err
	}
	return a.m.analyze(ctx, job, o)
}
