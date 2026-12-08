// Package glam is Glam (Phase 25 SPEC): cute looks for photos you already
// have. Faces are found in the webview (MediaPipe Tasks, frontend/src/glam/
// track); looks are compiled by the frontend (frontend/src/glam compileGlam)
// into editor effects and rendered by the editor's engine through core/viz's
// RenderBroker, like Color Grader. Face data is cached per photo in
// <cache>/glam/<photo key>/ and never leaves the machine (SPEC §0.3).
package glam

import (
	"context"
	"encoding/json"
	"slices"
	"sync"

	"toolbox/core"
	"toolbox/core/media"
	"toolbox/core/viz"
)

// ModuleID is the module's ID.
const ModuleID = "glam"

// Accepts lists the photos Glam takes.
func Accepts() []string { return slices.Clone(media.ImageExtensions()) }

// Config wires the module (wiring_glam.go).
type Config struct {
	Broker     *viz.RenderBroker                  // renders, finding faces and Mix happen in the main window
	Host       Host                               // overrides Broker (tests)
	MediaURL   func(path string) (string, error)  // MediaService.URLFor (models, face data, staged photos)
	Resolve    func(depID string) (string, error) // ffmpeg (WebP, Make it move)
	ModelsDir  string                             // <models>; the models live in <models>/glam
	CacheDir   string                             // <cache>/glam
	LooksFile  string                             // <support>/glam/looks.json
	LibraryDir func() string                      // <library>
	Outputs    core.OutputStore                   // Library registration for exports outside a job (nil = none)
}

// Module implements core.Module and core.ModelProvider (and, from W5,
// core.Chainable).
type Module struct {
	cfg Config

	dirLocks sync.Map // photo cache dir → *sync.Mutex: one stager per photo at a time
}

// New makes the module.
func New(cfg Config) *Module { return &Module{cfg: cfg} }

// Register adds the module to reg.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Glam", Icon: "sparkles", Category: core.CategoryImage,
		Tagline:     "Hundreds of cute looks for your photos",
		Description: "Finds the faces in your photos and gives them looks: soft skin, makeup, eye and hair colour, face paint, stickers, sparkles, colour and frames. Everything stays on this computer.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Extensions: Accepts()},
		Requires:    []string{"ffmpeg"},
		Order:       129, OutputSubdir: "Glam",
		MaxInputs: 4, // one photo per job (Enqueue splits), 2–4 for a strip
		Parts:     []string{},
	}
}

// IsInteractive implements core.InteractiveJobs: a single photo saved from
// the tool is something the user waits for.
func (m *Module) IsInteractive(raw json.RawMessage) bool {
	o, err := decodeOptions(raw)
	return err == nil && (o.Action == ActionSave || o.Action == ActionCompare || o.Action == ActionGrid)
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, raw json.RawMessage) error {
	if err := core.ValidateFileInputs(inputs, Accepts()); err != nil {
		return err
	}
	o, err := decodeOptions(raw)
	if err != nil {
		return err
	}
	return o.validate(len(inputs))
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	return m.run(ctx, job)
}
