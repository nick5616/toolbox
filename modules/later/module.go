// Package later is Later (Phase 28 Part B §B2.5): the queue of things to
// read, watch and try. Items live in the `later_items` table (core/store).
package later

import (
	"context"
	"encoding/json"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/store"
)

// Module IDs.
const (
	ModuleID    = "later"
	AddModuleID = "later-add" // hidden: the "Add to Later" step's jobs
)

// Item is one thing in the queue.
type Item = store.LaterItem

// Item kinds and states (the table's CHECK values).
const (
	KindLink  = "link"
	KindVideo = "video"
	KindPDF   = "pdf"
	KindFile  = "file"
	KindNote  = "note"

	StateTodo  = "todo"
	StateDoing = "doing"
	StateDone  = "done"
)

// Store is the queue's persistence (*store.LaterStore).
type Store interface {
	List(ctx context.Context) ([]Item, error)
	Get(ctx context.Context, id string) (Item, error)
	Put(ctx context.Context, it Item) error
	Delete(ctx context.Context, ids []string) error
	FindOpen(ctx context.Context, url, path string) (Item, bool, error)
}

// Deps is what Later needs from the app.
type Deps struct {
	Store Store
	// Jobs lets Follow watch an archive or download job (nil = it can't).
	Jobs *core.Jobs
	// Now is the clock (tests set it).
	Now func() time.Time
}

// Module is Later. It is job-less; as a pipeline step ("Add to Later",
// core.StepProvider) its work runs as jobs of the hidden AddModule.
type Module struct {
	d  Deps
	mu sync.Mutex // serialises read-modify-write of items
}

// New builds the module.
func New(d Deps) *Module { return &Module{d: d} }

func (m *Module) now() time.Time {
	if m.d.Now != nil {
		return m.d.Now()
	}
	return time.Now()
}

func (m *Module) nowMs() int64 { return m.now().UnixMilli() }

// Register adds Later and its hidden step module.
func Register(reg *core.Registry, m *Module) error {
	if err := reg.Register(m); err != nil {
		return err
	}
	return reg.Register(&AddModule{m: m})
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Later", Icon: "bookmark", Category: core.CategoryMind,
		Tagline:     "Read it, watch it, try it",
		Description: "A queue of links, videos, PDFs and tutorials. Keep your place, jot a note, snooze what isn't for now.",
		Status:      core.StatusReady, Order: 430, JobLess: true,
		Accepts: core.Accepts{Any: true, URLs: true},
	}
}

// Validate implements core.Module; job-less modules reject every job.
func (m *Module) Validate([]string, json.RawMessage) error { return core.ErrJobLess }

// Run implements core.Module; never called.
func (m *Module) Run(context.Context, *core.JobContext) error { return core.ErrJobLess }
