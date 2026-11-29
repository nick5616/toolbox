// Package sheetsplit is the Contact Sheet Splitter (Phase 23 SPEC §1.1,
// §4.2): a sheet in (PDF or image), one file per picture out, named by its
// caption, with a sheet.json manifest (core/contactsheet).
package sheetsplit

import (
	"context"
	"encoding/json"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
	"toolbox/core/pdfium"
)

// ModuleID is the Splitter's module ID.
const ModuleID = "sheet-split"

// OutputSubdir is the library folder runs write into.
const OutputSubdir = "Contact Sheets"

// Deps are the module's collaborators (wired in main.go).
type Deps struct {
	// PDF renders and reads PDFs (required for PDFs).
	PDF *pdfium.Renderer
	// OCR reads the text in one picture (a caption band). Nil, or OCRReady
	// false, means captions can't be read from pixels.
	OCR      func(ctx context.Context, imagePath string) (string, error)
	OCRReady func() bool
	// TmpDir is where previews keep scratch files.
	TmpDir string
}

// Module implements core.Module and core.Chainable.
type Module struct {
	d Deps
}

// New builds the module.
func New(d Deps) *Module { return &Module{d: d} }

// Register adds m to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Accepts lists the input extensions.
func Accepts() []string {
	return []string{".pdf", ".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp", ".heic", ".heif", ".bmp"}
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Contact Sheet Splitter", Icon: "grid-3x3", Category: core.CategoryImage,
		Tagline:     "Pull every picture out of a contact sheet",
		Description: "Takes a contact sheet or proof sheet (PDF or image) and saves each picture as its own file, named from the caption under it. PDFs give the embedded pictures exactly; scans and images are split by finding the grid.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Extensions: Accepts()},
		Order:       146, OutputSubdir: OutputSubdir, MaxInputs: MaxInputs, MaxConcurrent: 1,
		Interactive: true,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	if len(inputs) == 0 {
		return core.ValidationError("Add a contact sheet", map[string]string{"inputs": "Add a contact sheet"})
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
	return core.NotImplemented("Contact Sheet Splitter")
}

// PlanCell is one picture found on a page (preview).
type PlanCell struct {
	N             int              `json:"n"` // 1-based on the page, reading order
	Row           int              `json:"row"`
	Col           int              `json:"col"`
	Box           cs.Rect          `json:"box"` // page units (PagePlan.Unit)
	Caption       string           `json:"caption"`
	CaptionSource cs.CaptionSource `json:"captionSource"`
	Name          string           `json:"name"` // the file name it would get (without folder)
	Skipped       string           `json:"skipped"`
	Exact         bool             `json:"exact"`
	PixelW        int              `json:"pixelW"` // output size it would get
	PixelH        int              `json:"pixelH"`
}

// PagePlan is what the Splitter would do on one page.
type PagePlan struct {
	Page   int          `json:"page"` // 1-based
	Mode   cs.SplitMode `json:"mode"` // the mode used on this page
	Unit   string       `json:"unit"` // "pt" (PDF pictures) or "px"
	Width  float64      `json:"width"`
	Height float64      `json:"height"`
	Cells  []PlanCell   `json:"cells"`
	Layers []cs.Rect    `json:"layers"` // layers drawn over pictures
	// Preview is a JPEG data URL of the page (≤ 1400 px on the long side);
	// PreviewScale converts page units to its pixels.
	Preview      string  `json:"preview"`
	PreviewScale float64 `json:"previewScale"`
	Warning      string  `json:"warning"`
}

// SheetPlan is the quick look at a whole sheet.
type SheetPlan struct {
	Path        string       `json:"path"`
	Pages       int          `json:"pages"`
	Mode        cs.SplitMode `json:"mode"` // the mode Auto picked (or the one asked for)
	HasPictures bool         `json:"hasPictures"`
	HasText     bool         `json:"hasText"`
	// Estimate is the number of pictures, extrapolated from the analysed
	// pages when the sheet is long (Exact says whether every page was read).
	Estimate int      `json:"estimate"`
	Exact    bool     `json:"exact"`
	First    PagePlan `json:"first"`
	Warning  string   `json:"warning"`
}
