package picks

import (
	"bytes"
	"encoding/json"
	"fmt"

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

