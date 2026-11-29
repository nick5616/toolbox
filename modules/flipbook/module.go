// Package flipbook is Flipbook (Phase 22): a two-screen stop-motion studio.
// Projects are projectdocs of kind "flipbook" (a FlipDoc plus per-project
// files: .ink layers, photos, sounds, music); the "flipbook" job module does
// imports, exports and the pipeline step. Wave 0 holds the contracts (the
// document, options, the .ink codec and compositor, timing); the service's
// slow parts are stubs until Wave 1.
package flipbook

import (
	"encoding/json"
	"fmt"
	"slices"
	"sync"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/projectdocs"
)

// ModuleID is the module's ID; OutputSubdir is its library folder.
const (
	ModuleID     = "flipbook"
	OutputSubdir = "Flipbooks"
	// PackageExt is the shareable flipbook file's extension.
	PackageExt = ".flipbook"
)

// Deps are the module's collaborators (wired in main.go).
type Deps struct {
	Store       core.ProjectStore
	ProjectsDir string // <support>/projects
	// OpenURI opens a fixed OS settings URI (the privacy pages). Nil = unavailable.
	OpenURI func(uri string) error
	// GOOS overrides runtime.GOOS (tests).
	GOOS string
	// MediaURL turns a file inside a project into a /media/<token>/<name> URL
	// (api.MediaService.URLFor). Nil = the URL methods report "unavailable".
	MediaURL func(path string) (string, error)
	// Tool resolves a managed tool ("ffmpeg", "ffprobe") outside a job, for
	// early "needs FFmpeg" errors and the music length probe. Nil = unknown.
	Tool func(depID string) (string, error)
	// StampsDir is where stamps.json lives ("" = <ProjectsDir>/../flipbook).
	StampsDir string
}

// Module implements core.Module and core.Chainable.
type Module struct {
	d    Deps
	docs *projectdocs.Docs

	sizeMu sync.Mutex
	sizes  map[string][2]int // project ID -> canvas size (fixed at creation)

	stampMu sync.Mutex

	resMu      sync.Mutex
	results    map[string]ImportResult // import job ID -> result (too big for a job result at 999 frames)
	resultKeys []string
}

// New builds the module.
func New(d Deps) *Module {
	return &Module{d: d, docs: &projectdocs.Docs{
		Store: d.Store, Root: d.ProjectsDir, Kind: core.ProjectFlipbook, Summarize: summarize,
	}}
}

// summarize fills ProjectInfo.Items (frames) for listings.
func summarize(data string) (items, missing int) {
	var d struct {
		Frames []json.RawMessage `json:"frames"`
	}
	if json.Unmarshal([]byte(data), &d) != nil {
		return 0, 0
	}
	return len(d.Frames), 0
}

// Register adds the module.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Accepts lists what Flipbook takes: pictures, videos and .flipbook files.
func Accepts() []string {
	ex := slices.Concat(core.ImageExtensions, core.VideoExtensions, []string{PackageExt})
	slices.Sort(ex)
	return slices.Compact(ex)
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Flipbook", Icon: "book-open", Category: core.CategoryMedia,
		Tagline:     "Draw or shoot a stop-motion, flip it, add sound",
		Description: "A pocket animation studio with two screens: draw frames with onion skin, or shoot stop-motion with your camera, then add sounds and export an MP4, GIF, PNG frames or a sprite sheet.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Extensions: Accepts()},
		Recommends:  []string{deps.FFmpeg},
		Order:       142, OutputSubdir: OutputSubdir, MaxConcurrent: 2,
	}
}

// IsInteractive implements core.InteractiveJobs: imports are ones a user is
// waiting on, exports are not.
func (m *Module) IsInteractive(options json.RawMessage) bool {
	o, err := core.DecodeOptionsJSON[JobOptions](options)
	if err != nil {
		return false
	}
	switch o.Action {
	case ActionImportPhotos, ActionImportVideo, ActionImportPackage:
		return true
	}
	return false
}

// Validate implements core.Module. Import actions take their files as inputs.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[JobOptions](options)
	if err != nil {
		return err
	}
	return o.validate(len(inputs))
}

func (o JobOptions) validate(inputs int) error {
	need := func(ok bool, field string) error {
		if !ok {
			return fieldErr(field, fmt.Sprintf("The %s options are missing", field))
		}
		return nil
	}
	needInputs := func(min, max int, what string) error {
		if inputs < min || (max > 0 && inputs > max) {
			return core.ValidationError(what, nil)
		}
		return nil
	}
	switch o.Action {
	case ActionExport:
		if o.Project == "" {
			return core.ValidationError("Open a flipbook first", nil)
		}
		if err := need(o.Export != nil, "export"); err != nil {
			return err
		}
		return o.Export.Validate()
	case ActionImportPhotos:
		if o.Project == "" {
			return core.ValidationError("Open a flipbook first", nil)
		}
		if err := need(o.Photos != nil, "photos"); err != nil {
			return err
		}
		if err := needInputs(1, 0, "Choose at least one picture"); err != nil {
			return err
		}
		return o.Photos.Validate()
	case ActionImportVideo:
		if o.Project == "" {
			return core.ValidationError("Open a flipbook first", nil)
		}
		if err := need(o.Video != nil, "video"); err != nil {
			return err
		}
		if err := needInputs(1, 1, "Choose one video"); err != nil {
			return err
		}
		return o.Video.Validate()
	case ActionImportPackage:
		if err := need(o.Package != nil, "package"); err != nil {
			return err
		}
		return needInputs(1, 1, "Choose one .flipbook file")
	case ActionStep:
		if err := need(o.Step != nil, "step"); err != nil {
			return err
		}
		if err := needInputs(1, 0, "Give the step some pictures"); err != nil {
			return err
		}
		return o.Step.Validate()
	}
	return fieldErr("action", fmt.Sprintf("Unknown action %q", o.Action))
}
