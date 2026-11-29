package sheetsplit

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
)

var _ core.Chainable = (*Module)(nil)

// StepOptions are the step's options: Options without per-page edits.
type StepOptions struct {
	Mode          cs.SplitMode `json:"mode"`
	Name          NameMode     `json:"name"`
	Pattern       string       `json:"pattern"`
	Format        OutFormat    `json:"format"`
	Sensitivity   float64      `json:"sensitivity"`
	Trim          int          `json:"trim"`
	DPI           int          `json:"dpi"`
	IncludeLayers bool         `json:"includeLayers"`
	MinSide       int          `json:"minSide"`
	Captions      bool         `json:"captions"`
	Grid          Grid         `json:"grid"`
}

// DefaultStepOptions mirror DefaultOptions.
func DefaultStepOptions() StepOptions {
	o := DefaultOptions()
	return StepOptions{Mode: o.Mode, Name: o.Name, Pattern: o.Pattern, Format: o.Format, Sensitivity: o.Sensitivity,
		Trim: o.Trim, DPI: o.DPI, IncludeLayers: o.IncludeLayers, MinSide: o.MinSide, Captions: o.Captions, Grid: o.Grid}
}

// Options converts step options to job options.
func (s StepOptions) Options() Options {
	return Options{Mode: s.Mode, Name: s.Name, Pattern: s.Pattern, Format: s.Format, Sensitivity: s.Sensitivity,
		Trim: s.Trim, DPI: s.DPI, IncludeLayers: s.IncludeLayers, MinSide: s.MinSide, Captions: s.Captions, Grid: s.Grid,
		Edits: map[string][]CellEdit{}}
}

func decodeStep(raw json.RawMessage) (StepOptions, error) {
	o := DefaultStepOptions()
	if len(bytes.TrimSpace(raw)) != 0 {
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&o); err != nil {
			return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
		}
	}
	if err := o.Options().Validate(); err != nil {
		return o, plainProblem(err)
	}
	return o, nil
}

func plainProblem(err error) error {
	ae := core.AsAppError(err)
	if ae == nil || len(ae.Fields) == 0 {
		return err
	}
	for _, msg := range ae.Fields {
		return core.ValidationError(msg, ae.Fields)
	}
	return err
}

func stepSummary(o StepOptions) string {
	var parts []string
	switch o.Mode {
	case cs.ModeAuto:
		parts = append(parts, "auto")
	case cs.ModePDFPictures:
		parts = append(parts, "PDF pictures")
	case cs.ModeFind:
		parts = append(parts, "find on page")
	case cs.ModeGrid:
		parts = append(parts, fmt.Sprintf("%d×%d grid", o.Grid.Cols, o.Grid.Rows))
	}
	if o.Name == NameCaptions {
		parts = append(parts, "named from captions")
	} else {
		parts = append(parts, "named "+o.Pattern)
	}
	return strings.Join(parts, " · ")
}

// Step roles.
const (
	RolePicture  = "picture"
	RoleManifest = "manifest"
)

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultStepOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	return core.StepInfo{
		Accepts: m.Descriptor().Accepts,
		Produces: []core.StepProduct{
			{Role: RolePicture, Label: "Picture", Kind: core.KindImage, Many: true},
			{Role: RoleManifest, Label: "Sheet manifest", Kind: core.KindDocument, Exts: []string{".json"}},
		},
		Vars: []core.StepVar{
			{Name: "count", Label: "Pictures", Type: core.ValueNumber},
			{Name: "sheet", Label: "Sheet name"},
		},
		// The pattern has its own tokens ({sheet} {page} …), filled per
		// picture; PrepareStep still fills pipeline variables in it.
		Templates: []string{},
		Warnings:  []string{},
		Secrets:   []core.StepSecret{},
		Summary:   stepSummary(o),
	}, nil
}

// PrepareStep implements core.Chainable: one job per sheet.
func (m *Module) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	if len(req.Item.Files) == 0 {
		return nil, core.ValidationError("There's no contact sheet to split", nil)
	}
	keep := map[string]string{}
	for _, t := range patternTokens {
		keep[t] = "{" + t + "}"
	}
	var jobs []core.StepJob
	for _, f := range req.Item.Files {
		if err := core.ValidateFileInputs([]string{f.Path}, Accepts()); err != nil {
			return nil, plainProblem(err)
		}
		opts := o.Options()
		opts.Pattern, _ = core.ExpandVars(opts.Pattern, req.Item.Vars, keep)
		if err := opts.Validate(); err != nil {
			return nil, plainProblem(err)
		}
		jobs = append(jobs, core.StepJob{Inputs: []string{f.Path}, Options: opts})
	}
	return jobs, nil
}

// StepOutputs implements core.Chainable.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	n := 0
	for _, out := range job.Outputs {
		name := out.Name
		if name == "" {
			name = filepath.Base(out.Path)
		}
		if strings.EqualFold(filepath.Base(out.Path), cs.ManifestName) {
			res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: name, Kind: core.KindDocument,
				Role: RoleManifest, RoleLabel: "Sheet manifest", OutputID: out.ID})
			continue
		}
		n++
		res.Files = append(res.Files, core.RunFile{Path: out.Path, Name: name, Kind: core.KindImage,
			Role: RolePicture, RoleLabel: "Picture", OutputID: out.ID})
	}
	res.Vars["count"] = fmt.Sprint(n)
	if len(job.Inputs) > 0 {
		base := filepath.Base(job.Inputs[0])
		res.Vars["sheet"] = strings.TrimSuffix(base, filepath.Ext(base))
	}
	return res, nil
}
