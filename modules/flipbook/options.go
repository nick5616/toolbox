package flipbook

import (
	"fmt"
	"strings"
)

// Job actions (the one "flipbook" job type; SPEC §4.2).
const (
	ActionExport        = "export"
	ActionImportPhotos  = "import-photos"
	ActionImportVideo   = "import-video"
	ActionImportPackage = "import-package"
	ActionStep          = "step"
)

// JobOptions are the flipbook job's options. Import actions take their files
// as the job's inputs (photos: 1+, video: 1, package: 1 .flipbook file); the
// sub-options of the chosen Action must be set, the others nil.
type JobOptions struct {
	Action  string                `json:"action"` // Action* constants
	Project string                `json:"project,omitempty"`
	Export  *ExportOptions        `json:"export,omitempty"`
	Photos  *ImportPhotoOptions   `json:"photos,omitempty"`
	Video   *ImportVideoOptions   `json:"video,omitempty"`
	Package *ImportPackageOptions `json:"package,omitempty"`
	Step    *StepOptions          `json:"step,omitempty"`
}

// Export formats.
const (
	FormatMP4      = "mp4"
	FormatGIF      = "gif"
	FormatPNGZip   = "png-zip"
	FormatSheet    = "sheet"
	FormatFlipbook = "flipbook"
)

// Pad shapes (mp4 only).
var padShapes = []string{"", "16:9", "9:16", "1:1"}

// ExportOptions are SPEC §6's export options.
type ExportOptions struct {
	Format string `json:"format"` // "mp4" | "gif" | "png-zip" | "sheet" | "flipbook"
	From   int    `json:"from"`   // frame index, inclusive
	To     int    `json:"to"`     // frame index, inclusive; -1 = last
	Scale  int    `json:"scale"`  // 1..8; 0 = auto (mp4: largest integer that fits 1920x1080; gif: largest <= 640 px long side, min 1)
	Pad    string `json:"pad"`    // mp4 only: "" | "16:9" | "9:16" | "1:1"
	Loops  int    `json:"loops"`  // mp4: 1..20
	Sound  bool   `json:"sound"`  // mp4: default true
	Name   string `json:"name"`   // base name; default the flipbook's name
}

// DefaultExportOptions is an auto-scaled MP4 of the whole flipbook with sound.
func DefaultExportOptions() ExportOptions {
	return ExportOptions{Format: FormatMP4, From: 0, To: -1, Scale: 0, Loops: 1, Sound: true}
}

// Validate checks the options.
func (o ExportOptions) Validate() error {
	switch o.Format {
	case FormatMP4, FormatGIF, FormatPNGZip, FormatSheet, FormatFlipbook:
	default:
		return fieldErr("format", fmt.Sprintf("Unknown export format %q", o.Format))
	}
	if o.From < 0 {
		return fieldErr("from", "The first frame can't be negative")
	}
	if o.To < -1 || (o.To != -1 && o.To < o.From) {
		return fieldErr("to", "The last frame comes after the first")
	}
	if o.Scale < 0 || o.Scale > 8 {
		return fieldErr("scale", "Scale is 1 to 8 (0 = automatic)")
	}
	if !contains(padShapes, o.Pad) {
		return fieldErr("pad", "Padding is 16:9, 9:16 or 1:1")
	}
	if o.Loops < 1 || o.Loops > 20 {
		return fieldErr("loops", "Loops are 1 to 20")
	}
	if err := cleanNameCheck("name", o.Name); err != nil {
		return err
	}
	return nil
}

// Photo import choices.
const (
	FitCover   = "cover"
	FitContain = "contain"

	SortName  = "name"
	SortTaken = "taken"
	SortGiven = "given" // photos; the step calls it "input"
	SortInput = "input" // step

	AsPhoto = "photo"
	AsGuide = "guide"
)

// ImportPhotoOptions are the "From photos" options (SPEC §4.2).
type ImportPhotoOptions struct {
	Fit   string `json:"fit"`   // "cover" | "contain"
	Sort  string `json:"sort"`  // "name" | "taken" | "given"
	As    string `json:"as"`    // "photo" | "guide"
	Hold  int    `json:"hold"`  // 1..60
	After string `json:"after"` // frame ID to insert after ("" = the end)
}

// DefaultImportPhotoOptions: cover-fit photos by name, one tick each.
func DefaultImportPhotoOptions() ImportPhotoOptions {
	return ImportPhotoOptions{Fit: FitCover, Sort: SortName, As: AsPhoto, Hold: 1}
}

// Validate checks the options.
func (o ImportPhotoOptions) Validate() error {
	if o.Fit != FitCover && o.Fit != FitContain {
		return fieldErr("fit", "Fit is cover or contain")
	}
	if o.Sort != SortName && o.Sort != SortTaken && o.Sort != SortGiven {
		return fieldErr("sort", "Sort is name, taken or given")
	}
	if o.As != AsPhoto && o.As != AsGuide {
		return fieldErr("as", "Use pictures as photos or guides")
	}
	if o.Hold < 1 || o.Hold > MaxHold {
		return fieldErr("hold", "A frame lasts 1 to 60 ticks")
	}
	if o.After != "" && !ValidID(o.After) {
		return fieldErr("after", "Unknown frame")
	}
	return nil
}

// ImportVideoOptions are the "From a video" options (SPEC §4.2). The
// extraction rate is the flipbook's FPS divided by Every.
type ImportVideoOptions struct {
	StartMs int    `json:"startMs"`
	EndMs   int    `json:"endMs"`
	Every   int    `json:"every"` // take 1 of N ticks; default 1
	As      string `json:"as"`    // "photo" | "guide"
	After   string `json:"after"`
}

// DefaultImportVideoOptions: every tick, as a tracing guide (SPEC Q8).
func DefaultImportVideoOptions() ImportVideoOptions {
	return ImportVideoOptions{Every: 1, As: AsGuide}
}

// Validate checks the options.
func (o ImportVideoOptions) Validate() error {
	if o.StartMs < 0 {
		return fieldErr("startMs", "The start can't be negative")
	}
	if o.EndMs <= o.StartMs {
		return fieldErr("endMs", "The end comes after the start")
	}
	if o.Every < 1 || o.Every > 60 {
		return fieldErr("every", "Take 1 of every 1 to 60 ticks")
	}
	if o.As != AsPhoto && o.As != AsGuide {
		return fieldErr("as", "Use frames as photos or guides")
	}
	if o.After != "" && !ValidID(o.After) {
		return fieldErr("after", "Unknown frame")
	}
	return nil
}

// ImportPackageOptions are the .flipbook import options.
type ImportPackageOptions struct {
	// Name names the new project ("" = the name inside the file).
	Name string `json:"name"`
}

// ImportedFrame is one picture an import made.
type ImportedFrame struct {
	PhotoID string `json:"photoId"`
	Source  string `json:"source"`
	TakenMs int64  `json:"takenMs"` // Unix ms from EXIF when known, else 0
}

// SkippedFile is an input an import left out, with the reason.
type SkippedFile struct {
	Path   string `json:"path"`
	Reason string `json:"reason"`
}

// ImportResult is an import job's result (read with FlipbookService.ImportResult).
type ImportResult struct {
	Frames  []ImportedFrame `json:"frames"`
	Skipped []SkippedFile   `json:"skipped"`
	// Project is set by package imports: the new project's ID.
	Project string `json:"project,omitempty"`
}

// Step sizes ("source" = the first image's size, made even, capped at 1920 x 1080).
var stepSizes = []string{"pocket", "classic", "wide", "square", "tall", "hd", "fhd", "source"}

// StepOptions are the pipeline step's options (SPEC §8).
type StepOptions struct {
	Size     string `json:"size"`     // a preset ID or "source"
	Fit      string `json:"fit"`      // "cover" | "contain"
	FPS      int    `json:"fps"`      // one of SpeedSteps
	Hold     int    `json:"hold"`     // ticks per picture, 1..60
	Format   string `json:"format"`   // "mp4" | "gif"
	Scale    int    `json:"scale"`    // 0 = auto
	Pad      string `json:"pad"`      // mp4: "" | "16:9" | "9:16" | "1:1"
	Loops    int    `json:"loops"`    // mp4: 1..20
	PingPong bool   `json:"pingPong"` // append the pictures in reverse
	Sort     string `json:"sort"`     // "name" | "taken" | "input"
	Overlay  string `json:"overlay"`  // a flipbook project ID ("" none)
	Paper    string `json:"paper"`    // padding colour for contain-fit
	Name     string `json:"name"`     // output name; takes {vars}
}

// DefaultStepOptions: HD, cover-fit, 12 fps, one tick each, MP4.
func DefaultStepOptions() StepOptions {
	return StepOptions{
		Size: "hd", Fit: FitCover, FPS: 12, Hold: 1, Format: FormatMP4, Scale: 0, Pad: "", Loops: 1,
		Sort: SortName, Paper: DefaultPaper, Name: "Stop-motion {date}",
	}
}

// Validate checks the options.
func (o StepOptions) Validate() error {
	if !contains(stepSizes, o.Size) {
		return fieldErr("size", fmt.Sprintf("Unknown size %q", o.Size))
	}
	if o.Fit != FitCover && o.Fit != FitContain {
		return fieldErr("fit", "Fit is cover or contain")
	}
	if !ValidFPS(o.FPS) {
		return fieldErr("fps", "Speed isn't one of the speed steps")
	}
	if o.Hold < 1 || o.Hold > MaxHold {
		return fieldErr("hold", "A picture lasts 1 to 60 ticks")
	}
	if o.Format != FormatMP4 && o.Format != FormatGIF {
		return fieldErr("format", "The step makes an MP4 or a GIF")
	}
	if o.Scale < 0 || o.Scale > 8 {
		return fieldErr("scale", "Scale is 1 to 8 (0 = automatic)")
	}
	if !contains(padShapes, o.Pad) {
		return fieldErr("pad", "Padding is 16:9, 9:16 or 1:1")
	}
	if o.Loops < 1 || o.Loops > 20 {
		return fieldErr("loops", "Loops are 1 to 20")
	}
	if o.Sort != SortName && o.Sort != SortTaken && o.Sort != SortInput {
		return fieldErr("sort", "Sort is name, taken or input order")
	}
	if o.Paper != "" && !ValidHex(o.Paper) {
		return fieldErr("paper", "Paper must be a colour like #f6f1e3")
	}
	return cleanNameCheck("name", o.Name)
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// cleanNameCheck refuses names that could leave the output folder. Templates
// ({date}) are allowed.
func cleanNameCheck(field, name string) error {
	if len([]rune(name)) > 120 {
		return fieldErr(field, "That name is too long")
	}
	if strings.ContainsAny(name, `/\:*?"<>|`) || strings.Contains(name, "..") {
		return fieldErr(field, "A name can't contain / \\ : * ? \" < > |")
	}
	return nil
}
