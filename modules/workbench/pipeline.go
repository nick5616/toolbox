package workbench

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"toolbox/core"
)

// The "Log to project" pipeline step. Workbench is job-less, so the tool is a
// core.StepProvider and its jobs run on the hidden LogModule.

var (
	_ core.StepProvider = (*Module)(nil)
	_ core.Module       = (*LogModule)(nil)
)

// Attach says what the step does with the files it receives, besides listing
// them in the log entry.
type Attach string

const (
	AttachNone  Attach = "none"  // only list them in the log entry
	AttachFiles Attach = "files" // also add them to the project's Files
	AttachWall  Attach = "wall"  // also put the pictures on the progress wall
)

// StepOptions are what the user edits on a Log to project step.
type StepOptions struct {
	// Project is the project's ID.
	Project string `json:"project"`
	// Note is the log line and takes {vars}. Empty = just the files.
	Note   string `json:"note"`
	Attach Attach `json:"attach"`
}

// DefaultStepOptions logs a line and attaches the files.
func DefaultStepOptions() StepOptions { return StepOptions{Attach: AttachFiles} }

// LogOptions are a workbench-log job's options.
type LogOptions struct {
	Project string         `json:"project"`
	Note    string         `json:"note"`
	Attach  Attach         `json:"attach"`
	Carry   []core.RunFile `json:"carry"` // the step's files, passed on unchanged
}

type logResult struct {
	Files []core.RunFile `json:"files"`
}

func decodeStep(raw json.RawMessage) (StepOptions, error) {
	o, err := core.DecodeOptionsJSON[StepOptions](raw)
	if err != nil {
		return o, err
	}
	if o.Attach == "" {
		o.Attach = AttachFiles
	}
	switch o.Attach {
	case AttachNone, AttachFiles, AttachWall:
	default:
		return o, core.ValidationError("Choose what to do with the files", map[string]string{"attach": "Not an option"})
	}
	return o, nil
}

// StepType implements core.StepProvider.
func (m *Module) StepType() core.StepType {
	return core.StepType{
		ModuleID:    LogModuleID,
		Name:        "Log to project",
		Description: "Add a line and the files to a Workbench project's log",
		Accepts:     core.Accepts{Any: true},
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
		Accepts:  core.Accepts{Any: true},
		Produces: []core.StepProduct{{Many: true}}, // the files go on unchanged
		Vars:     []core.StepVar{}, Secrets: []core.StepSecret{}, Templates: []string{"/note"}, Warnings: []string{},
		NoFiles: true,
		Summary: "Log a line to a project",
	}
	if o.Project == "" {
		info.Warnings = append(info.Warnings, "Pick a project")
	} else if m.d.Store != nil {
		if p, err := m.docs.Load(context.Background(), o.Project); err != nil {
			info.Warnings = append(info.Warnings, "That project is gone")
		} else {
			info.Summary = "Log to " + p.Name
		}
	}
	return info, nil
}

// PrepareStep implements core.Chainable.
func (m *Module) PrepareStep(ctx context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStep(req.Options)
	if err != nil {
		return nil, err
	}
	if o.Project == "" {
		return nil, core.ValidationError("Pick a project to log to", nil)
	}
	var fileVars map[string]string
	if len(req.Item.Files) > 0 {
		fileVars = core.FileVars(req.Item.Files[0])
	}
	note, _ := core.ExpandVars(o.Note, req.Item.Vars, fileVars)
	paths := make([]string, 0, len(req.Item.Files))
	for _, f := range req.Item.Files {
		paths = append(paths, f.Path)
	}
	if strings.TrimSpace(note) == "" && len(paths) == 0 {
		return nil, core.ValidationError("There's nothing to log", nil).WithHint("Write a note or give the step files")
	}
	carry := make([]core.RunFile, len(req.Item.Files))
	copy(carry, req.Item.Files)
	return []core.StepJob{{Inputs: paths, Options: LogOptions{Project: o.Project, Note: note, Attach: o.Attach, Carry: carry}}}, nil
}

// StepOutputs implements core.Chainable: the files the step was given.
func (m *Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	if strings.TrimSpace(job.ResultJSON) == "" {
		return res, nil
	}
	var r logResult
	if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
		return res, fmt.Errorf("reading the result of job %s: %w", job.ID, err)
	}
	if r.Files != nil {
		res.Files = r.Files
	}
	return res, nil
}

// LogModule is the hidden module whose jobs write a step's log entry.
type LogModule struct{ m *Module }

// Descriptor implements core.Module.
func (l *LogModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: LogModuleID, Name: "Log to project", Icon: "hammer", Category: core.CategoryMind,
		Status: core.StatusReady, Hidden: true, Quiet: true, MaxConcurrent: 1, Interactive: true,
		Accepts: core.Accepts{Any: true},
	}
}

// Validate implements core.Module.
func (l *LogModule) Validate(_ []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[LogOptions](options)
	if err != nil {
		return err
	}
	if o.Project == "" {
		return core.ValidationError("Pick a project to log to", nil)
	}
	return nil
}

// Run implements core.Module.
func (l *LogModule) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[LogOptions](job)
	if err != nil {
		return err
	}
	job.SetTitle("Log to project")
	if strings.TrimSpace(o.Note) == "" && len(job.Inputs) == 0 {
		return core.ValidationError("There's nothing to log", nil)
	}
	files := cleanPaths(job.Inputs)
	_, err = l.m.updateNamed(ctx, o.Project, func(d *Doc, name string, now int64) error {
		if err := l.m.appendLog(d, name, o.Note, files); err != nil {
			return err
		}
		switch o.Attach {
		case AttachFiles:
			return addFiles(d, files, now)
		case AttachWall:
			return addPictures(d, files, now)
		}
		return nil
	})
	if err != nil {
		return err
	}
	job.Progress(1, "Logged")
	carry := o.Carry
	if carry == nil {
		carry = []core.RunFile{}
	}
	return job.SetResult(logResult{Files: carry})
}
