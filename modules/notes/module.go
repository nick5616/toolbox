// Package notes is Notebook (Phase 28 Part B §B2.2): plain Markdown notes in
// <library>/Notes/ with [[links]], backlinks and daily notes. The engine is
// core/notes; this package is the tool's module, its Wails service and its
// two pipeline steps ("Append to note", "Make a note from template").
package notes

import (
	"context"
	"encoding/json"

	"toolbox/core"
	"toolbox/core/notes"
)

// Module IDs.
const (
	// ModuleID is the Notebook tool. It is job-less (an editor), and as a
	// pipeline step ("Append to note", core.StepProvider) its work runs as
	// jobs of the hidden JobModule.
	ModuleID = "notes"
	// JobModuleID is the hidden module whose jobs write notes for steps.
	JobModuleID = "notes-job"
	// MakeModuleID is the hidden "Make a note from template" step.
	MakeModuleID = "notes-make"
)

var (
	_ core.Module       = Module{}
	_ core.StepProvider = Module{}
	_ core.Module       = (*JobModule)(nil)
	_ core.Module       = (*MakeModule)(nil)
	_ core.StepProvider = (*MakeModule)(nil)
)

// Register adds Notebook and its hidden step modules. nb may be nil in tests
// that only describe steps; running one then fails with "Notebook unavailable".
func Register(reg *core.Registry, nb *notes.Notebook) error {
	for _, m := range []core.Module{Module{nb: nb}, &JobModule{nb: nb}, &MakeModule{nb: nb}} {
		if err := reg.Register(m); err != nil {
			return err
		}
	}
	return nil
}

// Module is the Notebook tool.
type Module struct{ nb *notes.Notebook }

// Descriptor implements core.Module.
func (Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Notebook", Icon: "notebook-pen", Category: core.CategoryMind,
		Tagline:     "Plain Markdown notes that link to each other and to your files",
		Description: "Notes are .md files in your Library's Notes folder, with [[links]], backlinks, daily notes and embeds of anything your tools made.",
		Status:      core.StatusReady, Order: 20, JobLess: true,
		// Send to → Notebook takes any file: it adds a link to today's note.
		Accepts: core.Accepts{Any: true},
	}
}

// Validate implements core.Module; job-less modules reject every job.
func (Module) Validate([]string, json.RawMessage) error { return core.ErrJobLess }

// Run implements core.Module; never called.
func (Module) Run(context.Context, *core.JobContext) error { return core.ErrJobLess }

// JobModule is the hidden module whose jobs write notes for pipeline steps.
type JobModule struct{ nb *notes.Notebook }

// Descriptor implements core.Module.
func (*JobModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: JobModuleID, Name: "Notebook", Icon: "notebook-pen", Category: core.CategoryMind,
		Status: core.StatusReady, Hidden: true, Quiet: true, Interactive: true, MaxConcurrent: 1,
	}
}

// MakeModule is the hidden "Make a note from template" step.
type MakeModule struct{ nb *notes.Notebook }

// Descriptor implements core.Module.
func (*MakeModule) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: MakeModuleID, Name: "Make a note from template", Icon: "file-plus", Category: core.CategoryMind,
		Tagline: "Start a new note from a template",
		Status:  core.StatusReady, Hidden: true, HiddenStep: true, JobLess: true, Order: 21,
	}
}

// Validate implements core.Module; the work runs as JobModule jobs.
func (*MakeModule) Validate([]string, json.RawMessage) error { return core.ErrJobLess }

// Run implements core.Module; never called.
func (*MakeModule) Run(context.Context, *core.JobContext) error { return core.ErrJobLess }
