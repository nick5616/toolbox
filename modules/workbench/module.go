package workbench

import (
	"context"
	"encoding/json"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/projectdocs"
)

// Module IDs.
const (
	ModuleID          = "workbench"
	LogModuleID       = "workbench-log"       // hidden: the "Log to project" step's jobs
	TimelapseModuleID = "workbench-timelapse" // hidden: "Make a timelapse" jobs
)

// Deps is what Workbench needs from the app.
type Deps struct {
	Store       core.ProjectStore
	ProjectsDir string // <support>/projects
	// Library is the library folder right now (settings can move it).
	Library func() string
	// Append adds Markdown to a note (relative to <library>/Notes) through the
	// Notebook, so history and the index stay consistent; it creates the note.
	// Nil = Workbench writes the file itself.
	Append func(rel, markdown string) error
	// Jobs submits timelapse jobs (nil = "Make a timelapse" says it can't).
	Jobs *core.Jobs
	// Now is the clock (tests set it).
	Now func() time.Time
}

// Module is Workbench. It is job-less; as a pipeline step ("Log to project",
// core.StepProvider) its work runs as jobs of the hidden LogModule.
type Module struct {
	d    Deps
	docs *projectdocs.Docs
	mu   sync.Mutex // serialises read-modify-write of project documents
}

var _ core.StepProvider = (*Module)(nil)

// New builds the module.
func New(d Deps) *Module {
	m := &Module{d: d}
	m.docs = &projectdocs.Docs{Store: d.Store, Root: d.ProjectsDir, Kind: core.ProjectWorkbench, Summarize: summarize, Flags: flags}
	return m
}

// Docs exposes the project documents (tests, wiring).
func (m *Module) Docs() *projectdocs.Docs { return m.docs }

func (m *Module) now() time.Time {
	if m.d.Now != nil {
		return m.d.Now()
	}
	return time.Now()
}

func (m *Module) nowMs() int64 { return m.now().UnixMilli() }

func decodeDoc(data string) (Doc, bool) {
	var d Doc
	if err := json.Unmarshal([]byte(data), &d); err != nil {
		return d, false
	}
	d.normalize()
	return d, true
}

// summarize fills ProjectInfo.Items (open actions) and Missing (attached files
// and wall pictures that no longer exist).
func summarize(data string) (int, int) {
	d, ok := decodeDoc(data)
	if !ok {
		return 0, 0
	}
	paths := make([]string, 0, len(d.Files)+len(d.Wall))
	for _, f := range d.Files {
		paths = append(paths, f.Path)
	}
	for _, p := range d.Wall {
		paths = append(paths, p.Path)
	}
	return d.OpenActions(), projectdocs.MissingPaths(paths...)
}

// flags are per-project facts for listings: its status.
func flags(data string) []string {
	d, ok := decodeDoc(data)
	if !ok {
		return nil
	}
	return []string{string(d.Status)}
}

// Register adds Workbench and its two hidden modules.
func Register(reg *core.Registry, m *Module) error {
	if err := reg.Register(m); err != nil {
		return err
	}
	if err := reg.Register(&LogModule{m: m}); err != nil {
		return err
	}
	return reg.Register(&TimelapseModule{m: m})
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Workbench", Icon: "hammer", Category: core.CategoryMind,
		Tagline:     "Hobby projects with a log, a clock and a progress wall",
		Description: "Keep each project's next actions, build log, files, time spent, numbers over time and progress photos in one place. The log is a plain note in your Library.",
		Status:      core.StatusReady, Order: 410, JobLess: true,
		Accepts: core.Accepts{Any: true},
	}
}

// Validate implements core.Module; job-less modules reject every job.
func (m *Module) Validate([]string, json.RawMessage) error { return core.ErrJobLess }

// Run implements core.Module; never called.
func (m *Module) Run(context.Context, *core.JobContext) error { return core.ErrJobLess }
