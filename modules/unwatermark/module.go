// Package unwatermark is the Watermark Remover (Phase 23 SPEC §1.2, §4.3):
// learn a logo from a batch, then take it out of every picture (un-blend
// where see-through, inpaint where solid). Pure Go except the fill, which is
// the engine's LaMa (eraser.inpaint) through Deps.Inpaint. Metadata is copied
// unchanged (§0.2).
package unwatermark

import (
	"context"
	"encoding/json"

	"toolbox/core"
)

// ModuleID is the Remover's module ID; EstimateModuleID is its hidden quiet
// companion that learns a logo.
const (
	ModuleID         = "unwatermark"
	EstimateModuleID = "unwatermark-estimate"
)

// Deps are the module's collaborators (wired in main.go).
type Deps struct {
	// Dir is <support>/watermarks.
	Dir string
	// TmpDir is for previews' scratch files.
	TmpDir string
	// Inpaint fills mask (white = fill) in image and writes the result into
	// outDir, returning its path. Nil, or InpaintReady false, means fill
	// isn't available (Auto falls back to un-blend everywhere).
	Inpaint      func(ctx context.Context, image, mask, outDir string) (string, error)
	InpaintReady func() bool
	// Resolve finds tools (ffmpeg for WebP, exiftool for metadata).
	Resolve func(depID string) (string, error)
}

// Module implements core.Module and core.Chainable.
type Module struct {
	d     Deps
	store *Store
}

// New builds the module.
func New(d Deps) *Module { return &Module{d: d, store: NewStore(d.Dir)} }

// Register adds the module and its estimate companion.
func Register(reg *core.Registry, m *Module) error {
	if err := reg.Register(m); err != nil {
		return err
	}
	return reg.Register(&estimateModule{m: m})
}

// Accepts lists the input extensions.
func Accepts() []string {
	return []string{".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp", ".heic", ".heif"}
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Watermark Remover", Icon: "eraser", Category: core.CategoryImage,
		Tagline:     "Learn a logo from a batch, then take it out of every picture",
		Description: "Finds the logo that's the same on many pictures, isolates it (colour and see-through-ness), and removes it: un-blending where it's see-through and filling where it's solid. Credits in the files' metadata are kept.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Extensions: Accepts()},
		Order:       147, OutputSubdir: OutputSubdir, MaxInputs: MaxInputs, MaxConcurrent: 1,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	if len(inputs) == 0 {
		return core.ValidationError("Add at least one picture", map[string]string{"inputs": "Add at least one picture"})
	}
	if err := core.ValidateFileInputs(inputs, Accepts()); err != nil {
		return err
	}
	o, err := core.DecodeOptionsJSON[Options](options)
	if err != nil {
		return err
	}
	return o.Validate()
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	return core.NotImplemented("Watermark Remover")
}

// estimateModule learns a logo (hidden, quiet, interactive).
type estimateModule struct{ m *Module }

func (e *estimateModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: EstimateModuleID, Name: "Find the logo", Icon: "eraser", Category: core.CategoryImage,
		Status: core.StatusReady, Hidden: true, Quiet: true, Interactive: true,
		Accepts: core.Accepts{Extensions: Accepts()}, MaxInputs: MaxInputs, MaxConcurrent: 1, NotAStep: true,
	}
}

func (e *estimateModule) Validate(inputs []string, options json.RawMessage) error {
	if len(inputs) == 0 {
		return core.ValidationError("Add pictures with the logo", nil)
	}
	if err := core.ValidateFileInputs(inputs, Accepts()); err != nil {
		return err
	}
	_, err := core.DecodeOptionsJSON[EstimateOptions](options)
	return err
}

func (e *estimateModule) Run(ctx context.Context, job *core.JobContext) error {
	return core.NotImplemented("Find the logo")
}
