package unwatermark

import (
	"fmt"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
)

// Rect is a box in pixels (top-left origin).
type Rect = cs.Rect

// Anchor is what a logo's position is measured from.
type Anchor string

const (
	AnchorCenter      Anchor = "center"
	AnchorTopLeft     Anchor = "top-left"
	AnchorTopRight    Anchor = "top-right"
	AnchorBottomLeft  Anchor = "bottom-left"
	AnchorBottomRight Anchor = "bottom-right"
	AnchorFree        Anchor = "free" // searched for anywhere
)

// ScaleRule is how a logo scales with picture size.
type ScaleRule string

const (
	ScaleWithWidth     ScaleRule = "with-width"
	ScaleWithShortSide ScaleRule = "with-short-side"
	ScaleFixed         ScaleRule = "fixed"
)

// Watermark is a learned (or painted) logo, stored in
// <support>/watermarks/<id>/{logo.png,meta.json} (SPEC §2.2).
type Watermark struct {
	ID        string    `json:"id"` // 16 hex
	Name      string    `json:"name"`
	RefW      int       `json:"refW"` // the picture size the box is measured at
	RefH      int       `json:"refH"`
	Box       Rect      `json:"box"` // in reference pixels
	Anchor    Anchor    `json:"anchor"`
	Scale     ScaleRule `json:"scale"`
	Solid     float64   `json:"solid"`   // alpha at or above which pixels are filled (default 0.85)
	Samples   int       `json:"samples"` // pictures it was learned from
	Quality   float64   `json:"quality"` // 0..1
	FromMask  bool      `json:"fromMask"`
	CreatedAt int64     `json:"createdAt"`
	// Logo is a PNG data URL of logo.png on a checkerboard-free transparent
	// background, ≤ 512 px (listing/preview only; never stored in meta.json).
	Logo string `json:"logo,omitempty"`
}

// WatermarkRef names a watermark: a saved one (ID) or a just-estimated one
// that isn't saved yet (TempID, from Estimate; kept for the app session).
type WatermarkRef struct {
	ID     string `json:"id"`
	TempID string `json:"tempId"`
}

// Method is how the logo is taken out.
type Method string

const (
	MethodAuto    Method = "auto"    // un-blend where see-through, fill where solid
	MethodUnblend Method = "unblend" // un-blend only
	MethodFill    Method = "fill"    // fill (inpaint) the whole logo
)

// Options are a removal run's options.
type Options struct {
	Watermark  WatermarkRef `json:"watermark"`
	Method     Method       `json:"method"`
	Strength   float64      `json:"strength"`   // 0.8..1.2, default 1
	CleanEdges bool         `json:"cleanEdges"` // default true
	// Solid overrides the watermark's Solid when > 0 (0.5..1).
	Solid float64 `json:"solid"`
	// NeedsLook is the clean score under which a picture is listed under
	// "Need a look" (0..1, default 0.6).
	NeedsLook float64 `json:"needsLook"`
	// BatchName names the output folder; "" = "<first input's folder> <date>".
	BatchName string `json:"batchName"`
	// Learn learns the logo from these pictures first (pipelines); the
	// Watermark reference is then ignored.
	Learn bool `json:"learn"`
}

// Limits and defaults.
const (
	MaxInputs        = 5000
	MaxEstimate      = 300 // pictures sampled to learn a logo
	MaxSaved         = 50
	DefaultSolid     = 0.85
	DefaultNeedsLook = 0.6
	OutputSubdir     = "Unwatermarked"
)

// DefaultOptions are the defaults.
func DefaultOptions() Options {
	return Options{Method: MethodAuto, Strength: 1, CleanEdges: true, NeedsLook: DefaultNeedsLook}
}

// Validate checks the options (the watermark reference is checked at run).
func (o Options) Validate() error {
	bad := func(field, msg string) error { return core.ValidationError(msg, map[string]string{field: msg}) }
	switch o.Method {
	case MethodAuto, MethodUnblend, MethodFill:
	default:
		return bad("method", fmt.Sprintf("Unknown method %q", o.Method))
	}
	if o.Strength < 0.8 || o.Strength > 1.2 {
		return bad("strength", "Strength is 0.8 to 1.2")
	}
	if o.Solid != 0 && (o.Solid < 0.5 || o.Solid > 1) {
		return bad("solid", "Solid is 0.5 to 1")
	}
	if o.NeedsLook < 0 || o.NeedsLook > 1 {
		return bad("needsLook", "The clean score is 0 to 1")
	}
	return nil
}

// FileResult is one picture's outcome.
type FileResult struct {
	Input  string  `json:"input"`
	Output string  `json:"output"` // "" when it failed
	Score  float64 `json:"score"`  // clean score 0..1
	Found  bool    `json:"found"`  // the logo was found (else copied unchanged)
	Filled bool    `json:"filled"` // some pixels were inpainted
	Error  string  `json:"error"`
}

// Result is a removal job's result.
type Result struct {
	Folder    string       `json:"folder"`
	Files     []FileResult `json:"files"`
	NeedsLook []string     `json:"needsLook"` // outputs under the threshold
	Warning   string       `json:"warning"`
}

// EstimateResult is an estimate job's result.
type EstimateResult struct {
	TempID    string    `json:"tempId"`
	Watermark Watermark `json:"watermark"` // Logo filled
	Found     bool      `json:"found"`     // quality ≥ 0.4
	Aligned   int       `json:"aligned"`   // pictures it was found in
	Sampled   int       `json:"sampled"`
	// Sample is the picture the box is shown on, and SampleBox the box there.
	Sample    string `json:"sample"`
	SampleBox Rect   `json:"sampleBox"`
	Message   string `json:"message"` // e.g. "Couldn't isolate a logo; paint over it instead"
}

// PreviewResult is a before/after for one picture.
type PreviewResult struct {
	Before string  `json:"before"` // JPEG data URLs ≤ 1200 px
	After  string  `json:"after"`
	Score  float64 `json:"score"`
	Found  bool    `json:"found"`
	Box    Rect    `json:"box"` // where the logo was found, in preview pixels
}

// EstimateOptions are the estimate job's options.
type EstimateOptions struct {
	// Hint is a box the user drew on Hint's picture (pixels of that picture);
	// zero = find it.
	Hint     Rect   `json:"hint"`
	HintPath string `json:"hintPath"`
}
