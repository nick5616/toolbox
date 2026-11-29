package picks

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"

	"toolbox/core"
)

var _ core.Chainable = (*Module)(nil)

// Step roles.
const (
	RolePicked = "picked"
	RoleList   = "list"
	RoleSheet  = "sheet"
)

func decodeStep(raw json.RawMessage) (StepOptions, error) {
	o := DefaultStepOptions()
	if len(bytes.TrimSpace(raw)) != 0 {
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&o); err != nil {
			return o, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
		}
	}
	if err := o.Validate(); err != nil {
		return o, err
	}
	return o, nil
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultStepOptions() }

// DescribeStep implements core.Chainable. The step takes every item's
// pictures together (one session for the run).
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	summary := fmt.Sprintf("you pick %d", o.Target)
	if o.Mode == StepSuggest {
		summary = fmt.Sprintf("suggest %d", o.Target)
	}
	produces := []core.StepProduct{
		{Role: RolePicked, Label: "Picked picture", Kind: core.KindImage, Many: true},
		{Role: RoleList, Label: "Picks list", Kind: core.KindDocument, Exts: []string{".txt"}},
	}
	if o.Sheet {
		produces = append(produces, core.StepProduct{Role: RoleSheet, Label: "Picks sheet", Kind: core.KindDocument, Exts: []string{".pdf"}})
	}
	return core.StepInfo{
		Accepts:  m.Descriptor().Accepts,
		Produces: produces,
		Vars: []core.StepVar{
			{Name: "picked_count", Label: "Pictures picked", Type: core.ValueNumber},
			{Name: "list", Label: "Picks list (camera names and notes)"},
		},
		Together:  true,
		Templates: []string{"/name"},
		Warnings:  []string{},
		Secrets:   []core.StepSecret{},
		Summary:   summary,
	}, nil
}

// PrepareStep implements core.Chainable.
//
// Ask: the first call makes a session linked to the cell (Doc.Link) and
// returns core.ErrWaiting("Pick {target} in Picks", …); later calls find it
// by its link and wait until Doc.Done, then return the export job.
// Suggest: makes the session, waits for its analysis (ErrWaiting), applies
// the suggestion as picks and returns the export job.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	if _, err := decodeStep(req.Options); err != nil {
		return nil, err
	}
	return nil, core.NotImplemented("Picks step")
}

// StepOutputs implements core.Chainable: the picked pictures (copies when
// exported, else the originals passed through), the list and the sheet.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	var r ExportResult
	if job.ResultJSON == "" || json.Unmarshal([]byte(job.ResultJSON), &r) != nil {
		return res, core.Errorf(core.CodeInternal, "The picks export returned no result")
	}
	_ = filepath.Base
	return res, core.NotImplemented("Picks step outputs")
}
