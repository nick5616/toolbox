package later

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"toolbox/core"
)

// The "Add to Later" pipeline step. Later is job-less, so the tool is a
// core.StepProvider and its jobs run on the hidden AddModule.

var (
	_ core.StepProvider = (*Module)(nil)
	_ core.Module       = (*AddModule)(nil)
)

// MaxSnoozeHours is a week of snooze at most from a step.
const MaxSnoozeHours = 24 * 365

// StepOptions are what the user edits on an Add to Later step.
type StepOptions struct {
	// URL is a link to queue when the step gets no files; takes {vars}.
	URL string `json:"url"`
	// Title names the item (takes {vars}); empty = the file's or link's name.
	Title string `json:"title"`
	// Note is the note kept with each item (takes {vars}).
	Note string `json:"note"`
	// SnoozeHours hides the new items for that long (0 = show at once).
	SnoozeHours int `json:"snoozeHours"`
}

// DefaultStepOptions queues each file as it is.
func DefaultStepOptions() StepOptions { return StepOptions{} }

// AddOptions are a later-add job's options.
type AddOptions struct {
	Items []NewItem      `json:"items"`
	Carry []core.RunFile `json:"carry"` // the step's files, passed on unchanged
}

type addResult struct {
	Files []core.RunFile `json:"files"`
}

func decodeStep(raw json.RawMessage) (StepOptions, error) {
	o, err := core.DecodeOptionsJSON[StepOptions](raw)
	if err != nil {
		return o, err
	}
	if o.SnoozeHours < 0 || o.SnoozeHours > MaxSnoozeHours {
		return o, core.ValidationError("Snooze for 0 hours or more", map[string]string{"snoozeHours": "Out of range"})
	}
	return o, nil
}

// StepType implements core.StepProvider.
func (m *Module) StepType() core.StepType {
	return core.StepType{
		ModuleID:    AddModuleID,
		Name:        "Add to Later",
		Description: "Queue files or a link to read, watch or try later",
		Accepts:     core.Accepts{Any: true, URLs: true},
	}
}

// StepDefaults implements core.Chainable.
func (m *Module) StepDefaults() any { return DefaultStepOptions() }

// DescribeStep implements core.Chainable.
func (m *Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStep(options)
	if err != nil {
		return core.StepInfo{}, err
	}
	info := core.StepInfo{
		Accepts:  core.Accepts{Any: true, URLs: true},
		Produces: []core.StepProduct{{Many: true}}, // the files go on unchanged
		Vars:     []core.StepVar{}, Secrets: []core.StepSecret{}, Templates: []string{"/url", "/title", "/note"}, Warnings: []string{},
		NoFiles: strings.TrimSpace(o.URL) != "",
		Summary: "Queue each file in Later",
	}
	if strings.TrimSpace(o.URL) != "" {
		info.Summary = "Queue a link in Later"
	}
	return info, nil
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	var until int64
	if o.SnoozeHours > 0 {
		until = m.now().Add(time.Duration(o.SnoozeHours) * time.Hour).UnixMilli()
	}
	vars := req.Item.Vars
	expand := func(tpl string, fv map[string]string) string {
		s, _ := core.ExpandVars(tpl, vars, fv)
		return strings.TrimSpace(s)
	}
	var items []NewItem
	var inputs []string
	for _, f := range req.Item.Files {
		fv := core.FileVars(f)
		items = append(items, NewItem{Path: f.Path, Title: expand(o.Title, fv), Note: expand(o.Note, fv), SnoozeUntil: until})
		inputs = append(inputs, f.Path)
	}
	if len(items) == 0 {
		var fv map[string]string
		url := expand(o.URL, fv)
		if url == "" {
			return nil, core.ValidationError("There's nothing to queue", nil).WithHint("Give the step files, or a link")
		}
		items = append(items, NewItem{URL: url, Title: expand(o.Title, fv), Note: expand(o.Note, fv), SnoozeUntil: until})
	}
	carry := make([]core.RunFile, len(req.Item.Files))
	copy(carry, req.Item.Files)
	return []core.StepJob{{Inputs: inputs, Options: AddOptions{Items: items, Carry: carry}}}, nil
}

// StepOutputs implements core.Chainable: the files the step was given.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	if strings.TrimSpace(job.ResultJSON) == "" {
		return res, nil
	}
	var r addResult
	if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
		return res, fmt.Errorf("reading the result of job %s: %w", job.ID, err)
	}
	if r.Files != nil {
		res.Files = r.Files
	}
	return res, nil
}

// AddModule is the hidden module whose jobs queue items.
type AddModule struct{ m *Module }

// Descriptor implements core.Module.
func (a *AddModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: AddModuleID, Name: "Add to Later", Icon: "bookmark", Category: core.CategoryMind,
		Status: core.StatusReady, Hidden: true, Quiet: true, MaxConcurrent: 1, Interactive: true,
		Accepts: core.Accepts{Any: true, URLs: true},
	}
}

// Validate implements core.Module.
func (a *AddModule) Validate(_ []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[AddOptions](options)
	if err != nil {
		return err
	}
	if len(o.Items) == 0 {
		return core.ValidationError("There's nothing to queue", nil)
	}
	for _, n := range o.Items {
		// Files are checked when the job runs (they may not exist yet).
		if n.Path == "" {
			if _, err := build(n); err != nil {
				return err
			}
		}
	}
	return nil
}

// Run implements core.Module.
func (a *AddModule) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[AddOptions](job)
	if err != nil {
		return err
	}
	job.SetTitle("Add to Later")
	res, err := a.m.Add(ctx, o.Items)
	if err != nil {
		return err
	}
	job.Progress(1, fmt.Sprintf("Queued %d", res.Added))
	carry := o.Carry
	if carry == nil {
		carry = []core.RunFile{}
	}
	return job.SetResult(addResult{Files: carry})
}
