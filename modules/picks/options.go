package picks

import (
	"fmt"

	"toolbox/core"
)

// ExportOptions are the export job's options (module "picks").
type ExportOptions struct {
	ProjectID string `json:"projectId"`
	List      bool   `json:"list"`   // picks.txt + picks.csv (default true)
	Sheet     bool   `json:"sheet"`  // picks-sheet.pdf (default true)
	Copies    bool   `json:"copies"` // copy the picked pictures, named by camera stem (default false)
	Report    bool   `json:"report"` // the Rounds report: "Report <date>.md" + ".csv" (SPEC Phase 27 §4.6)
	// Collections copies the photos into child folders by how you engaged
	// with Rounds ("1 Picks", "2 Close calls", …; SPEC Phase 27 §16).
	Collections bool `json:"collections"`
	// Folder names the output folder under <library>/Picks/; "" = the
	// session's name.
	Folder string `json:"folder"`
}

// DefaultExportOptions are the defaults.
func DefaultExportOptions() ExportOptions { return ExportOptions{List: true, Sheet: true} }

// Validate checks the options.
func (o ExportOptions) Validate() error {
	if o.ProjectID == "" {
		return core.ValidationError("Open a picks session first", nil)
	}
	if !o.List && !o.Sheet && !o.Copies && !o.Report && !o.Collections {
		return core.ValidationError("Choose something to export", nil)
	}
	return nil
}

// ExportResult is the export job's result.
type ExportResult struct {
	Folder string   `json:"folder"`
	List   string   `json:"list"`  // picks.txt ("" when not written)
	CSV    string   `json:"csv"`   // picks.csv
	Sheet  string   `json:"sheet"` // picks-sheet.pdf
	Copies []string `json:"copies"`
	// Report and ReportCSV are "Report <date>.md" and ".csv" ("" when not written).
	Report    string `json:"report"`
	ReportCSV string `json:"reportCsv"`
	// Collections are the child folders written (Collections on).
	Collections []CollectionResult `json:"collections"`
	Picked      []string           `json:"picked"` // the picked originals, in session order
	Count       int                `json:"count"`  // pictures picked
	Text        string             `json:"text"`   // picks.txt's content (for Copy and {list})
}

// CollectionResult is one collection folder written by the export.
type CollectionResult struct {
	Name   string `json:"name"`   // "1 Picks"
	Folder string `json:"folder"` // its full path
	Count  int    `json:"count"`
}

// AnalyzeOptions are the hidden analysis job's options.
type AnalyzeOptions struct {
	ProjectID string `json:"projectId"`
	// Regroup keeps quality numbers and recomputes groups only.
	Regroup bool `json:"regroup"`
}

// StepMode is how the pipeline step chooses.
type StepMode string

const (
	StepAsk     StepMode = "ask"     // make a session, open Picks, wait until Done
	StepSuggest StepMode = "suggest" // take the suggestion automatically
)

// StepOptions are the pipeline step's options.
type StepOptions struct {
	Mode   StepMode `json:"mode"`
	Target int      `json:"target"`
	// Name names the session; takes {vars}. Default "{pipeline} {date}".
	Name   string `json:"name"`
	Sheet  bool   `json:"sheet"`
	Copies bool   `json:"copies"`
}

// DefaultStepOptions ask for 20.
func DefaultStepOptions() StepOptions {
	return StepOptions{Mode: StepAsk, Target: DefaultTarget, Name: "{pipeline} {date}", Sheet: true}
}

// Validate checks step options.
func (s StepOptions) Validate() error {
	switch s.Mode {
	case StepAsk, StepSuggest:
	default:
		return core.ValidationError(fmt.Sprintf("Unknown mode %q", s.Mode), map[string]string{"mode": "Unknown mode"})
	}
	if s.Target < 1 || s.Target > MaxTarget {
		msg := fmt.Sprintf("Choose 1 to %d pictures", MaxTarget)
		return core.ValidationError(msg, map[string]string{"target": msg})
	}
	return nil
}
