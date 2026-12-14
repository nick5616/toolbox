package notes

import (
	"context"
	"os"
	"time"

	"toolbox/core"
	"toolbox/core/notes"
)

// Service is Notebook's typed Wails service: a thin layer over core/notes.
type Service struct {
	nb   *notes.Notebook
	open func(path string) error
}

// NewService builds the service. open opens a file in its default app (main.go
// passes Wails' browser.OpenFile; modules never import Wails); nil disables
// OpenNote and OpenEmbed. It is a constructor argument, not a method, so it
// stays out of the bindings.
func NewService(nb *notes.Notebook, open func(path string) error) *Service {
	return &Service{nb: nb, open: open}
}

// OpenNote opens a note in the default app for .md files.
func (s *Service) OpenNote(path string) error {
	abs, err := s.nb.AbsPath(path)
	if err != nil {
		return err
	}
	if _, err := os.Stat(abs); err != nil {
		return core.Errorf(core.CodeNotFound, "That note doesn't exist")
	}
	return s.openFile(abs)
}

// OpenEmbed opens an embedded library file in its default app. Only files
// inside the library resolve.
func (s *Service) OpenEmbed(target string) error {
	e := s.nb.ResolveEmbed(target)
	if !e.Found || e.Path == "" {
		return core.Errorf(core.CodeNotFound, "That file isn't in your library")
	}
	return s.openFile(e.Path)
}

func (s *Service) openFile(abs string) error {
	if s.open == nil {
		return core.Errorf(core.CodeInternal, "Opening files isn't available here")
	}
	return s.open(abs)
}

// LinkTarget is what a [[link]] points at.
type LinkTarget struct {
	Found bool      `json:"found"`
	Note  notes.Row `json:"note"`
}

// AppendShape and MakeShape expose the step option types to the bindings.
func (s *Service) AppendShape() AppendOptions { return DefaultAppendOptions() }

// MakeShape exposes the Make step's options type to the bindings.
func (s *Service) MakeShape() MakeOptions { return DefaultMakeOptions() }

// Templates lists the note starters.
func (s *Service) Templates() []notes.Template { return notes.Templates() }

// List is the tree's data: every note and folder.
func (s *Service) List() (notes.Listing, error) { return s.nb.List() }

// Hold keeps the folder watcher running; call it every 10 s while a Notebook
// or Atlas window is open. The first call also rescans the folder.
func (s *Service) Hold() { s.nb.Hold() }

// Rescan re-reads the notes folder now and returns what changed.
func (s *Service) Rescan() (notes.Changed, error) { return s.nb.Rescan(context.Background()) }

// Open reads a note.
func (s *Service) Open(path string) (notes.Doc, error) { return s.nb.Open(path) }

// Save writes a note. baseMTime is the mtime Open or the last Save returned
// (0 for a new note); a changed file answers Conflict unless force is set.
func (s *Service) Save(path, content string, baseMTime int64, force bool) (notes.SaveResult, error) {
	return s.nb.Save(path, content, baseMTime, force)
}

// Create makes a note from a template in folder ("" = Notes/).
func (s *Service) Create(folder, title, template string) (notes.Doc, error) {
	return s.nb.Create(folder, title, template)
}

// CreateFolder makes a folder under Notes/.
func (s *Service) CreateFolder(path string) error { return s.nb.CreateFolder(path) }

// Daily opens (and creates) the daily note for a date (YYYY-MM-DD, "" = today).
func (s *Service) Daily(date string) (notes.Doc, error) { return s.nb.Daily(date) }

// Append adds markdown to a note ("today" or "" = today's daily note).
func (s *Service) Append(path, markdown string) (notes.Doc, error) {
	return s.nb.Append(path, markdown)
}

// SendToToday is Send to → Notebook: it adds a line for each file (an embed or
// link) and the text, under its title, to today's note.
func (s *Service) SendToToday(files []string, title, body string) (notes.Doc, error) {
	if len(files) > 200 {
		return notes.Doc{}, core.ValidationError("Send up to 200 files at a time", nil)
	}
	md := s.nb.SendEntry(files, title, body, time.Now())
	return s.nb.Append(notes.TodayPath, md)
}

// Rename moves a note and rewrites the [[links]] that pointed at it.
func (s *Service) Rename(from, to string) (notes.RenameResult, error) { return s.nb.Rename(from, to) }

// Trash moves a note to the OS trash.
func (s *Service) Trash(path string) error { return s.nb.Trash(path) }

// Backlinks lists the notes that link to a note.
func (s *Service) Backlinks(path string) ([]notes.Backlink, error) { return s.nb.Backlinks(path, 100) }

// Unlinked lists the notes that mention a note's name without linking to it.
func (s *Service) Unlinked(path string) ([]notes.Backlink, error) {
	return s.nb.Unlinked(context.Background(), path, 30)
}

// Tags lists every tag with its note count.
func (s *Service) Tags() ([]notes.TagCount, error) { return s.nb.Tags() }

// NotesWithTag lists the notes carrying a tag.
func (s *Service) NotesWithTag(tag string) ([]notes.Row, error) { return s.nb.NotesWithTag(tag) }

// SearchTitles finds notes by title or path, for [[ autocomplete.
func (s *Service) SearchTitles(query string, limit int) ([]notes.Row, error) {
	return s.nb.SearchTitles(query, limit)
}

// Headings lists a note's headings, for [[note# autocomplete.
func (s *Service) Headings(path string) ([]string, error) { return s.nb.Headings(path) }

// ResolveLink finds the note a [[target]] means.
func (s *Service) ResolveLink(target string) (LinkTarget, error) {
	row, ok, err := s.nb.ResolveLink(target)
	return LinkTarget{Found: ok, Note: row}, err
}

// ResolveEmbed finds the library file a ![[target]] means (nothing outside the library resolves).
func (s *Service) ResolveEmbed(target string) notes.Embed { return s.nb.ResolveEmbed(target) }

// AbsPath is where a note lives on disk, for Show in folder / Open / Save a copy.
func (s *Service) AbsPath(path string) (string, error) { return s.nb.AbsPath(path) }

// Versions lists a note's kept earlier versions (30 days), newest first.
func (s *Service) Versions(path string) ([]notes.Version, error) { return s.nb.Versions(path) }

// ReadVersion returns an earlier version's text.
func (s *Service) ReadVersion(path, id string) (string, error) { return s.nb.ReadVersion(path, id) }
