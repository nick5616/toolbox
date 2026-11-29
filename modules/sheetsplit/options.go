package sheetsplit

import (
	"fmt"
	"strings"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
)

// NameMode is how output files are named.
type NameMode string

const (
	NameCaptions NameMode = "captions" // the caption's stem ("DSC09967"); the pattern when a cell has none
	NamePattern  NameMode = "pattern"  // always the pattern
)

// OutFormat is the output file type.
type OutFormat string

const (
	FormatKeep OutFormat = "keep" // embedded JPEGs unchanged; everything else PNG
	FormatJPEG OutFormat = "jpeg" // JPEG q 95 (embedded JPEGs still unchanged)
	FormatPNG  OutFormat = "png"
)

// CaptionPlace is where captions sit relative to pictures (Grid mode).
type CaptionPlace string

const (
	CaptionBelow CaptionPlace = "below"
	CaptionAbove CaptionPlace = "above"
	CaptionNone  CaptionPlace = "none"
)

// Grid is the user's grid (Grid mode). Margins and gaps are percentages of
// the page's width (left/right/gapX) or height (top/bottom/gapY).
type Grid struct {
	Rows    int          `json:"rows"`    // 1..40
	Cols    int          `json:"cols"`    // 1..40
	Top     float64      `json:"top"`     // 0..45
	Right   float64      `json:"right"`   // 0..45
	Bottom  float64      `json:"bottom"`  // 0..45
	Left    float64      `json:"left"`    // 0..45
	GapX    float64      `json:"gapX"`    // 0..30
	GapY    float64      `json:"gapY"`    // 0..30
	Caption CaptionPlace `json:"caption"` // band beside each cell that holds its caption
	// CaptionSize is the caption band's height in % of a cell (0..40).
	CaptionSize float64 `json:"captionSize"`
	// Exact keeps the computed boxes (no edge refinement).
	Exact bool `json:"exact"`
}

// CellEdit is the user's change to one found cell on one page.
type CellEdit struct {
	// N is the cell's 1-based index on the page (reading order) in the plan
	// the edit was made on; 0 adds a new box.
	N       int     `json:"n"`
	Exclude bool    `json:"exclude"`
	Box     cs.Rect `json:"box"` // zero = unchanged
}

// Options are the Splitter's options.
type Options struct {
	Mode cs.SplitMode `json:"mode"` // auto | pdf-pictures | find | grid
	Name NameMode     `json:"name"`
	// Pattern names files: {sheet} {page} {row} {col} {n} {caption} (and
	// pipeline variables in a step). Default "{sheet} p{page} {n}".
	Pattern string    `json:"pattern"`
	Format  OutFormat `json:"format"`
	// Sensitivity 0..1 (Find): higher finds fainter edges. Default 0.5.
	Sensitivity float64 `json:"sensitivity"`
	// Trim px off every side of every picture (Find/Grid), 0..50.
	Trim int `json:"trim"`
	// DPI for rendering PDF pages in Find/Grid mode, 72..600. Default 300.
	DPI int `json:"dpi"`
	// IncludeLayers renders cells with the layers drawn over them (as they
	// appear) instead of the embedded picture (PDF pictures mode).
	IncludeLayers bool `json:"includeLayers"`
	// MinSide skips pictures whose short side is below it (px), 0..2000.
	MinSide int `json:"minSide"`
	// Captions reads captions (PDF text, or OCR in Find/Grid). Default true.
	Captions bool `json:"captions"`
	Grid     Grid `json:"grid"`
	// Edits are per-page cell edits from the preview, by 1-based page
	// ("*" = every page). Only for one sheet at a time.
	Edits map[string][]CellEdit `json:"edits"`
}

// DefaultPattern is the default name pattern.
const DefaultPattern = "{sheet} p{page} {n}"

// Limits.
const (
	MaxInputs   = 50
	MaxPages    = 2000
	MaxCells    = 10_000
	MaxRenderPx = 12_000 // long side of a rendered page in Find mode
)

// DefaultGrid is a 4 × 4 grid with captions below.
func DefaultGrid() Grid {
	return Grid{Rows: 4, Cols: 4, Top: 2, Right: 3, Bottom: 2, Left: 3, GapX: 3, GapY: 2, Caption: CaptionBelow, CaptionSize: 8}
}

// DefaultOptions are the defaults.
func DefaultOptions() Options {
	return Options{
		Mode: cs.ModeAuto, Name: NameCaptions, Pattern: DefaultPattern, Format: FormatKeep,
		Sensitivity: 0.5, Trim: 0, DPI: 300, MinSide: 64, Captions: true,
		Grid: DefaultGrid(), Edits: map[string][]CellEdit{},
	}
}

var patternTokens = []string{"sheet", "page", "row", "col", "n", "caption"}

// PatternTokens lists the name pattern's own tokens.
func PatternTokens() []string { return append([]string(nil), patternTokens...) }

// Validate checks the options.
func (o Options) Validate() error {
	bad := func(field, msg string) error { return core.ValidationError(msg, map[string]string{field: msg}) }
	switch o.Mode {
	case cs.ModeAuto, cs.ModePDFPictures, cs.ModeFind, cs.ModeGrid:
	default:
		return bad("mode", fmt.Sprintf("Unknown mode %q", o.Mode))
	}
	switch o.Name {
	case NameCaptions, NamePattern:
	default:
		return bad("name", fmt.Sprintf("Unknown naming %q", o.Name))
	}
	if strings.TrimSpace(o.Pattern) == "" {
		return bad("pattern", "The name pattern is empty")
	}
	if strings.ContainsAny(o.Pattern, `/\:*?"<>|`) {
		return bad("pattern", `A name can't contain / \ : * ? " < > |`)
	}
	switch o.Format {
	case FormatKeep, FormatJPEG, FormatPNG:
	default:
		return bad("format", fmt.Sprintf("Unknown format %q", o.Format))
	}
	if o.Sensitivity < 0 || o.Sensitivity > 1 {
		return bad("sensitivity", "Sensitivity is between 0 and 1")
	}
	if o.Trim < 0 || o.Trim > 50 {
		return bad("trim", "Trim is 0 to 50 px")
	}
	if o.DPI < 72 || o.DPI > 600 {
		return bad("dpi", "DPI is 72 to 600")
	}
	if o.MinSide < 0 || o.MinSide > 2000 {
		return bad("minSide", "The smallest picture is 0 to 2000 px")
	}
	g := o.Grid
	if g.Rows < 1 || g.Rows > 40 || g.Cols < 1 || g.Cols > 40 {
		return bad("grid", "A grid has 1 to 40 rows and columns")
	}
	for _, v := range []float64{g.Top, g.Right, g.Bottom, g.Left} {
		if v < 0 || v > 45 {
			return bad("grid", "Margins are 0 to 45 %")
		}
	}
	if g.GapX < 0 || g.GapX > 30 || g.GapY < 0 || g.GapY > 30 {
		return bad("grid", "Gaps are 0 to 30 %")
	}
	switch g.Caption {
	case CaptionBelow, CaptionAbove, CaptionNone:
	default:
		return bad("grid", fmt.Sprintf("Unknown caption place %q", g.Caption))
	}
	if g.CaptionSize < 0 || g.CaptionSize > 40 {
		return bad("grid", "The caption band is 0 to 40 % of a cell")
	}
	return nil
}

// Result is the job's result (job.SetResult).
type Result struct {
	Folder   string       `json:"folder"`   // the output folder
	Manifest string       `json:"manifest"` // its sheet.json
	Written  int          `json:"written"`
	Skipped  int          `json:"skipped"`
	Pages    int          `json:"pages"`
	Mode     cs.SplitMode `json:"mode"`
	Named    int          `json:"named"` // pictures named from captions
	Warning  string       `json:"warning"`
}
