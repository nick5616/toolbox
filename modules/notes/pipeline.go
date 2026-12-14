package notes

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/notes"
)

// The two pipeline steps (SPEC §B2.2): "Append to note" (Notebook is a
// core.StepProvider) and "Make a note from template" (the hidden MakeModule).
// Both run as jobs of the hidden JobModule. A run's files are passed on
// unchanged by Append; Make produces the new note.

// AppendOptions are what the user edits on an Append to note step.
type AppendOptions struct {
	// Note is "today" (today's daily note) or a note path; takes {vars}
	// (e.g. "Projects/{project}").
	Note string `json:"note"`
	// Text is what to add; takes {vars}. May be empty when LinkFiles is on.
	Text string `json:"text"`
	// LinkFiles adds a line with an embed or link for every file the step
	// receives.
	LinkFiles bool `json:"linkFiles"`
}

// DefaultAppendOptions append a link to each file to today's note.
func DefaultAppendOptions() AppendOptions {
	return AppendOptions{Note: notes.TodayPath, LinkFiles: true}
}

// MakeOptions are what the user edits on a Make a note from template step.
type MakeOptions struct {
	// Template is a notes.Template ID ("blank", "idea", "bug", …).
	Template string `json:"template"`
	// Title names the note and fills the template's title; takes {vars}.
	Title string `json:"title"`
	// Folder is a folder under Notes/ ("" = Notes/); takes {vars}.
	Folder string `json:"folder"`
	// Body is added under the template; takes {vars}.
	Body string `json:"body"`
	// LinkFiles adds a line for every file the step receives.
	LinkFiles bool `json:"linkFiles"`
}

// DefaultMakeOptions make a blank note named after the first file.
func DefaultMakeOptions() MakeOptions {
	return MakeOptions{Template: "blank", Title: "{name}", LinkFiles: true}
}

// JobOptions are a notes-job job's options.
type JobOptions struct {
	Op        string         `json:"op"` // "append" | "make"
	Note      string         `json:"note"`
	Markdown  string         `json:"markdown"`
	Template  string         `json:"template"`
	Title     string         `json:"title"`
	Folder    string         `json:"folder"`
	Carry     []core.RunFile `json:"carry"` // files passed on unchanged (append)
	Producing bool           `json:"producing"`
}

// Job ops.
const (
	OpAppend = "append"
	OpMake   = "make"
)

type jobResult struct {
	Files []core.RunFile `json:"files"`
	Note  string         `json:"note"` // relative to Notes/
	Abs   string         `json:"abs"`
	Title string         `json:"title"`
}

func decodeStrict[T any](raw json.RawMessage, def T) (T, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return def, nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&def); err != nil {
		return def, core.ValidationError("Invalid options", nil).WithCause(fmt.Errorf("decode options: %w", err))
	}
	return def, nil
}

func firstFileVars(files []core.RunFile) map[string]string {
	if len(files) == 0 {
		return nil
	}
	return core.FileVars(files[0])
}

func paths(files []core.RunFile) []string {
	out := make([]string, 0, len(files))
	for _, f := range files {
		out = append(out, f.Path)
	}
	return out
}

func carry(files []core.RunFile) []core.RunFile {
	out := make([]core.RunFile, len(files))
	copy(out, files)
	return out
}

func noteVars() []core.StepVar {
	return []core.StepVar{
		{Name: "note_path", Label: "Note path", Type: core.ValueText},
		{Name: "note_name", Label: "Note name", Type: core.ValueText},
	}
}

func readResult(job core.Job) (jobResult, error) {
	var r jobResult
	if strings.TrimSpace(job.ResultJSON) == "" {
		return r, nil
	}
	if err := json.Unmarshal([]byte(job.ResultJSON), &r); err != nil {
		return r, fmt.Errorf("reading the result of job %s: %w", job.ID, err)
	}
	return r, nil
}

func ellipsize(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n-1]) + "…"
	}
	return s
}

// ---- Append to note ----

// StepType implements core.StepProvider.
func (Module) StepType() core.StepType {
	return core.StepType{
		ModuleID:    JobModuleID,
		Name:        "Append to note",
		Description: "Add text and links to a note, or to today's note",
		Accepts:     core.Accepts{Any: true},
	}
}

// StepDefaults implements core.Chainable.
func (Module) StepDefaults() any { return DefaultAppendOptions() }

// DescribeStep implements core.Chainable.
func (Module) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStrict(options, DefaultAppendOptions())
	if err != nil {
		return core.StepInfo{}, err
	}
	info := core.StepInfo{
		Accepts:  core.Accepts{Any: true},
		Produces: []core.StepProduct{{Many: true}}, // the files go on unchanged
		Vars:     noteVars(), Secrets: []core.StepSecret{}, Templates: []string{"/note", "/text"}, Warnings: []string{},
	}
	target := "today's note"
	if n := strings.TrimSpace(o.Note); n != "" && !strings.EqualFold(n, notes.TodayPath) {
		target = ellipsize(n, 30)
	}
	switch {
	case strings.TrimSpace(o.Text) != "" && o.LinkFiles:
		info.Summary = "Add text and links to " + target
	case strings.TrimSpace(o.Text) != "":
		info.Summary = "Add text to " + target
	case o.LinkFiles:
		info.Summary = "Add links to " + target
	default:
		info.Warnings = append(info.Warnings, "Turn on links or write some text, or there is nothing to add")
		info.Summary = "Nothing to add"
	}
	info.NoFiles = strings.TrimSpace(o.Text) != ""
	return info, nil
}

// PrepareStep implements core.Chainable.
func (m Module) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStrict(req.Options, DefaultAppendOptions())
	if err != nil {
		return nil, err
	}
	if m.nb == nil {
		return nil, core.Errorf(core.CodeInternal, "Notebook unavailable")
	}
	vars := firstFileVars(req.Item.Files)
	note, _ := core.ExpandVars(o.Note, req.Item.Vars, vars)
	note = strings.TrimSpace(note)
	if note == "" {
		note = notes.TodayPath
	}
	if !strings.EqualFold(note, notes.TodayPath) {
		if _, err := notes.CleanPath(note); err != nil {
			return nil, err
		}
	}
	text, _ := core.ExpandVars(o.Text, req.Item.Vars, vars)
	var files []string
	if o.LinkFiles {
		files = paths(req.Item.Files)
	}
	md := m.nb.SendEntry(files, "", text, time.Now())
	if strings.TrimSpace(md) == "" {
		return nil, core.ValidationError("There is nothing to add to the note", nil).
			WithHint("Write some text or turn on links to the files")
	}
	if len(md) > core.MaxVarBytes {
		return nil, core.ValidationError("That is too much text for one note entry", nil)
	}
	return []core.StepJob{{Options: JobOptions{Op: OpAppend, Note: note, Markdown: md, Carry: carry(req.Item.Files)}}}, nil
}

// StepOutputs implements core.Chainable: the files pass on; the note's path is a variable.
func (Module) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	r, err := readResult(job)
	if err != nil {
		return res, err
	}
	if r.Files != nil {
		res.Files = r.Files
	}
	res.Vars["note_path"], res.Vars["note_name"] = r.Note, notes.Stem(r.Note)
	return res, nil
}

// ---- Make a note from template ----

// StepType implements core.StepProvider.
func (*MakeModule) StepType() core.StepType {
	return core.StepType{
		ModuleID:    JobModuleID,
		Name:        "Make a note from template",
		Description: "Start a new note from a template",
		Accepts:     core.Accepts{Any: true},
	}
}

// StepDefaults implements core.Chainable.
func (*MakeModule) StepDefaults() any { return DefaultMakeOptions() }

// DescribeStep implements core.Chainable.
func (*MakeModule) DescribeStep(options json.RawMessage) (core.StepInfo, error) {
	o, err := decodeStrict(options, DefaultMakeOptions())
	if err != nil {
		return core.StepInfo{}, err
	}
	tpl, ok := notes.TemplateByID(o.Template)
	if !ok {
		return core.StepInfo{}, core.ValidationError("Unknown template", map[string]string{"template": "Pick one of the templates"})
	}
	return core.StepInfo{
		Accepts: core.Accepts{Any: true},
		Produces: []core.StepProduct{
			{Role: "note", Label: "Note", Kind: core.KindDocument, Exts: []string{".md"}},
		},
		Vars: noteVars(), Secrets: []core.StepSecret{}, Templates: []string{"/title", "/folder", "/body"}, Warnings: []string{},
		NoFiles: true,
		Summary: "New " + strings.ToLower(tpl.Name),
	}, nil
}

// PrepareStep implements core.Chainable.
func (m *MakeModule) PrepareStep(_ context.Context, req core.StepRequest) ([]core.StepJob, error) {
	o, err := decodeStrict(req.Options, DefaultMakeOptions())
	if err != nil {
		return nil, err
	}
	if m.nb == nil {
		return nil, core.Errorf(core.CodeInternal, "Notebook unavailable")
	}
	if _, ok := notes.TemplateByID(o.Template); !ok {
		return nil, core.ValidationError("Unknown template", map[string]string{"template": "Pick one of the templates"})
	}
	vars := firstFileVars(req.Item.Files)
	title, _ := core.ExpandVars(o.Title, req.Item.Vars, vars)
	if strings.TrimSpace(title) == "" {
		title = "Note " + time.Now().Format("2006-01-02 1504")
	}
	folder, _ := core.ExpandVars(o.Folder, req.Item.Vars, vars)
	body, _ := core.ExpandVars(o.Body, req.Item.Vars, vars)
	var files []string
	if o.LinkFiles {
		files = paths(req.Item.Files)
	}
	md := m.nb.SendEntry(files, "", body, time.Now())
	if len(md) > core.MaxVarBytes {
		return nil, core.ValidationError("That is too much text for one note", nil)
	}
	return []core.StepJob{{Options: JobOptions{
		Op: OpMake, Template: o.Template, Title: strings.TrimSpace(title), Folder: strings.TrimSpace(folder), Markdown: md, Producing: true,
	}}}, nil
}

// StepOutputs implements core.Chainable: the new note.
func (*MakeModule) StepOutputs(job core.Job) (core.StepResult, error) {
	res := core.StepResult{Files: []core.RunFile{}, Vars: map[string]string{}}
	r, err := readResult(job)
	if err != nil {
		return res, err
	}
	res.Files = r.Files
	if res.Files == nil {
		res.Files = []core.RunFile{}
	}
	res.Vars["note_path"], res.Vars["note_name"] = r.Note, notes.Stem(r.Note)
	return res, nil
}

// ---- The job ----

// Validate implements core.Module.
func (m *JobModule) Validate(_ []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[JobOptions](options)
	if err != nil {
		return err
	}
	switch o.Op {
	case OpAppend:
		if strings.TrimSpace(o.Markdown) == "" {
			return core.ValidationError("There is nothing to add to the note", nil)
		}
	case OpMake:
		if _, ok := notes.TemplateByID(o.Template); !ok {
			return core.ValidationError("Unknown template", nil)
		}
	default:
		return core.ValidationError("Unknown note action", nil)
	}
	return nil
}

// Run implements core.Module.
func (m *JobModule) Run(_ context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[JobOptions](job)
	if err != nil {
		return err
	}
	if m.nb == nil {
		return core.Errorf(core.CodeInternal, "Notebook unavailable")
	}
	var doc notes.Doc
	switch o.Op {
	case OpAppend:
		job.SetTitle("Add to a note")
		if doc, err = m.nb.Append(o.Note, o.Markdown); err != nil {
			return err
		}
	case OpMake:
		job.SetTitle("Make a note")
		if doc, err = m.nb.Create(o.Folder, o.Title, o.Template); err != nil {
			return err
		}
		if strings.TrimSpace(o.Markdown) != "" {
			if doc, err = m.nb.Append(doc.Path, o.Markdown); err != nil {
				return err
			}
		}
	}
	abs, _ := m.nb.AbsPath(doc.Path)
	res := jobResult{Note: doc.Path, Abs: abs, Title: doc.Title, Files: []core.RunFile{}}
	switch {
	case o.Producing:
		res.Files = []core.RunFile{{
			Path: abs, Name: filepath.Base(abs), Kind: core.KindDocument, Role: "note", RoleLabel: "Note",
		}}
	case o.Carry != nil:
		res.Files = o.Carry
	}
	job.Progress(1, "Added")
	return job.SetResult(res)
}
