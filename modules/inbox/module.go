// Package inbox is the Inbox (Phase 28 Part B §B2.1): capture a thought, a
// link, a file, the clipboard or a voice memo first, sort it later. Sorting
// writes plain Markdown notes into <library>/Notes/ (Notebook indexes them),
// records a project, or marks the item for Later or a board.
package inbox

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/store"
)

// ModuleID is the Inbox's module ID.
const ModuleID = "inbox"

// Store is the Inbox's table (core/store implements it).
type Store interface {
	AddInboxItem(ctx context.Context, it store.InboxItem) (store.InboxItem, error)
	GetInboxItem(ctx context.Context, id string) (store.InboxItem, error)
	InboxItems(ctx context.Context, open bool, limit int) ([]store.InboxItem, error)
	InboxItemsByID(ctx context.Context, ids []string) ([]store.InboxItem, error)
	OpenInboxCount(ctx context.Context) (int, error)
	UpdateInboxText(ctx context.Context, id, text string) error
	RouteInboxItems(ctx context.Context, ids []string, routedTo, project string, doneAt int64) (int, error)
}

// Deps is everything the Inbox needs from the app. Every hook may be nil: the
// feature behind it then reports that it isn't available.
type Deps struct {
	Store Store
	// Library is the library folder right now.
	Library func() string
	Emitter core.Emitter
	// Text is the local chat model (suggestions); nil or not ready = no suggestions.
	Text core.TextGenerator
	// Archive and Download start a Web Archiver / Downloader job for a link.
	Archive  func(url string) error
	Download func(url string) error
	// Transcribe starts a transcription job for a voice memo and returns its job ID.
	Transcribe func(path string) (jobID string, err error)
	// Observe follows jobs (core.Jobs.Observe); it carries a transcript back to its item.
	Observe func(fn func(core.Job)) (stop func())
	// Later queues items in Later (read / watch / try); Board puts them on a
	// board as tiles ("" board = the Inbox board) and returns its name. Both
	// run before the items are marked sorted, so a failure leaves them open
	// (Later skips what is already waiting, so trying again is safe). Nil =
	// that destination isn't available.
	Later func(ctx context.Context, items []Item) error
	Board func(ctx context.Context, board string, items []Item) (string, error)
	// AppendDaily adds Markdown to today's daily note through the Notebook
	// (history and index stay consistent) and returns the note's path
	// relative to <library>/Notes. Nil = the Inbox appends to the file itself.
	AppendDaily func(markdown string) (rel string, err error)
	// Register lists a file the Inbox copied or recorded in the Library (nil = not listed).
	Register func(path string)
	// Async runs background work (nil = a goroutine); tests run it inline.
	Async func(func())
	// Now is the clock (tests).
	Now func() time.Time
}

// Module implements core.Module and core.Chainable, and holds the logic the
// Service exposes.
type Module struct {
	d Deps

	noteMu sync.Mutex // serialises writes to notes

	mu    sync.Mutex
	watch map[string]string // transcription job ID -> item ID
	stop  func()
}

// New builds the module and starts following transcription jobs.
func New(d Deps) *Module {
	m := &Module{d: d, watch: map[string]string{}}
	if d.Observe != nil {
		m.stop = d.Observe(m.onJob)
	}
	return m
}

// Close stops following jobs.
func (m *Module) Close() {
	m.mu.Lock()
	stop := m.stop
	m.stop = nil
	m.mu.Unlock()
	if stop != nil {
		stop()
	}
}

// Register adds m to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

func (m *Module) now() time.Time {
	if m.d.Now != nil {
		return m.d.Now()
	}
	return time.Now()
}

func (m *Module) library() (string, error) {
	if m.d.Library == nil {
		return "", core.Errorf(core.CodeInternal, "The library folder isn't set up")
	}
	lib := m.d.Library()
	if strings.TrimSpace(lib) == "" {
		return "", core.ValidationError("Choose a library folder in Settings first", nil)
	}
	return lib, nil
}

func (m *Module) inboxDir() (string, error) {
	lib, err := m.library()
	if err != nil {
		return "", err
	}
	return filepath.Join(lib, "Inbox"), nil
}

func (m *Module) notesDir() (string, error) {
	lib, err := m.library()
	if err != nil {
		return "", err
	}
	return filepath.Join(lib, "Notes"), nil
}

func (m *Module) emitChanged(ctx context.Context) {
	if m.d.Emitter == nil || m.d.Store == nil {
		return
	}
	n, err := m.d.Store.OpenInboxCount(ctx)
	if err != nil {
		return
	}
	m.d.Emitter.Emit(EventChanged, Changed{Open: n})
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Inbox", Icon: "inbox", Category: core.CategoryMind,
		Tagline:     "Capture first, sort later",
		Description: "Jot a thought, save a link, drop a file, grab the clipboard or record a voice memo from anywhere, then sort it into notes, projects, Later or boards.",
		Status:      core.StatusReady,
		Accepts:     core.Accepts{Any: true, URLs: true},
		Order:       10, OutputSubdir: "Inbox", Interactive: true,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	o, err := decodeStep(options)
	if err != nil {
		return err
	}
	if len(inputs) == 0 && strings.TrimSpace(o.Text) == "" {
		return core.ValidationError("Add a file or some text", map[string]string{"text": "Add a file or some text"})
	}
	return nil
}

// Run implements core.Module: the files are copied into the Inbox folder and
// each becomes an item; Text (if any) becomes one more.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[Options](job)
	if err != nil {
		return err
	}
	if m.d.Store == nil {
		return core.Errorf(core.CodeInternal, "The Inbox isn't ready yet")
	}
	total := len(job.Inputs)
	if strings.TrimSpace(o.Text) != "" {
		total++
	}
	done := 0
	if strings.TrimSpace(o.Text) != "" {
		if _, err := m.addText(ctx, o.Text, "", o.Project, "pipeline"); err != nil {
			return err
		}
		done++
		job.Progress(float64(done)/float64(total), "Added a note")
	}
	for _, in := range job.Inputs {
		if err := ctx.Err(); err != nil {
			return err
		}
		if isURL(in) {
			if _, err := m.addLink(ctx, in, "", o.Project, "pipeline"); err != nil {
				return err
			}
		} else {
			dst, err := copyInto(job.OutputDir, in)
			if err != nil {
				return err
			}
			if _, err := job.Output(dst); err != nil {
				return err
			}
			if _, err := m.d.Store.AddInboxItem(ctx, store.InboxItem{
				Kind: store.InboxFile, Path: dst, Source: "pipeline", Project: strings.TrimSpace(o.Project),
			}); err != nil {
				return err
			}
		}
		done++
		job.Progress(float64(done)/float64(total), filepath.Base(in))
	}
	m.emitChanged(ctx)
	return nil
}

// copyInto copies the file src into dir under its own name (never
// overwriting) and returns the new path. A file already inside dir stays put.
func copyInto(dir, src string) (string, error) {
	st, err := os.Stat(src)
	if err != nil {
		return "", core.ValidationError("Can't read "+filepath.Base(src), nil).WithCause(err)
	}
	if st.IsDir() {
		return "", core.ValidationError(filepath.Base(src)+" is a folder; add the files inside it", nil)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("create Inbox folder: %w", err)
	}
	if inside(dir, src) {
		return src, nil
	}
	base := filepath.Base(src)
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	var lastErr error
	for try := 0; try < 8; try++ {
		dst := core.UniquePath(dir, stem, ext)
		if err := copyExcl(src, dst); err != nil {
			if os.IsExist(err) {
				lastErr = err
				continue
			}
			return "", fmt.Errorf("copy %s into the Inbox: %w", base, err)
		}
		return dst, nil
	}
	return "", fmt.Errorf("copy %s into the Inbox: %w", base, lastErr)
}

// inside reports whether path is dir or below it.
func inside(dir, path string) bool {
	rel, err := filepath.Rel(dir, path)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

// listInLibrary lists a file in the Library, if the app asked for that.
func (m *Module) listInLibrary(path string) {
	if m.d.Register != nil && path != "" {
		m.d.Register(path)
	}
}
