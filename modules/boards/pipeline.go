package boards

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strconv"
	"strings"

	"toolbox/core"
)

// Pipeline step adapter: "Add to board". Files and links go on the chosen
// board as tiles and pass on unchanged to the next step.

var _ core.Chainable = (*Module)(nil)

func bad(field, msg string) error {
	return core.ValidationError(msg, map[string]string{field: msg})
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := core.DecodeOptionsJSON[Options](options)
	if err != nil {
		return core.StepInfo{}, err
	}
	info := core.StepInfo{
		Accepts: core.Accepts{Extensions: Accepts(), URLs: true},
		// The files pass through (no Kind/Exts = the same as the input).
		Produces:  []core.StepProduct{{Role: "", Label: "The same files", Many: true}},
		Vars:      []core.StepVar{{Name: "board", Label: "Board name"}, {Name: "added", Label: "Tiles added", Type: core.ValueNumber}},
		Templates: []string{"/boardName"}, Warnings: []string{}, Secrets: []core.StepSecret{},
		Summary: "Add to a board",
	}
	if err := o.validate(); err != nil {
		return info, bad("boardId", "Pick a board, or name one to make")
	}
	switch {
	case o.BoardID != "":
		if m.cfg.Store != nil {
			p, err := m.docs.Load(context.Background(), o.BoardID)
			if err != nil {
				return info, bad("boardId", "The board isn't there any more. Pick another")
			}
			info.Summary = "Add to " + p.Name
		}
	default:
		info.Summary = "Add to " + strings.TrimSpace(o.BoardName)
	}
	if o.Palette {
		info.Summary += " · with colours"
	}
	return info, nil
}

// PrepareStep implements core.Chainable: one job per item.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := core.DecodeOptionsJSON[Options](req.Options)
	if err != nil {
		return nil, err
	}
	if err := o.validate(); err != nil {
		return nil, bad("boardId", "Pick a board, or name one to make")
	}
	o.BoardName, _ = core.ExpandVars(o.BoardName, req.Item.Vars)
	if o.BoardID == "" && strings.TrimSpace(o.BoardName) == "" {
		return nil, bad("boardName", "The board's name came out empty")
	}
	var inputs []string
	for _, f := range req.Item.Files {
		inputs = append(inputs, f.Path)
	}
	if len(inputs) == 0 {
		return nil, nil
	}
	return []core.StepJob{{Inputs: inputs, Options: o}}, nil
}

// StepOutputs implements core.Chainable: the inputs, unchanged, and what was added.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: make([]core.RunFile, 0, len(job.Inputs)), Vars: map[string]string{}}
	for _, in := range job.Inputs {
		name := in
		if !isLink(in) {
			name = filepath.Base(in)
		}
		res.Files = append(res.Files, core.RunFile{Path: in, Name: name})
	}
	var r AddResult
	if job.ResultJSON != "" && json.Unmarshal([]byte(job.ResultJSON), &r) == nil {
		res.Vars["board"] = r.Board
		res.Vars["added"] = strconv.Itoa(r.Added)
	}
	return res, nil
}
