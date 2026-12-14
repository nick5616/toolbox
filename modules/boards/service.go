package boards

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"

	"toolbox/core"
)

// Service is Boards' typed Wails service.
type Service struct{ m *Module }

// NewService builds the service.
func NewService(m *Module) *Service { return &Service{m: m} }

// List returns the boards, most recently updated first.
func (s *Service) List() ([]core.ProjectInfo, error) { return s.m.docs.List(context.Background()) }

// Get returns a board.
func (s *Service) Get(id string) (Board, error) { return s.m.Get(context.Background(), id) }

// Create makes an empty board.
func (s *Service) Create(name string) (core.ProjectInfo, error) {
	return s.m.Create(context.Background(), name)
}

// Save validates and stores a board.
func (s *Service) Save(id, name string, doc Board) (core.ProjectInfo, error) {
	return s.m.Save(context.Background(), id, name, doc)
}

// Duplicate copies a board.
func (s *Service) Duplicate(id string) (core.ProjectInfo, error) {
	return s.m.docs.Duplicate(context.Background(), id)
}

// Delete removes a board and its thumbnail. The pictures and notes it points
// to are not touched.
func (s *Service) Delete(id string) error { return s.m.docs.Delete(context.Background(), id) }

// Tiles makes unplaced tiles for files and web addresses (sizes from the
// pictures); the canvas puts them where the user dropped them.
func (s *Service) Tiles(inputs []string) ([]Tile, error) {
	tiles, _, err := s.m.tilesFor(context.Background(), inputs, false)
	if tiles == nil {
		tiles = []Tile{}
	}
	return tiles, err
}

// Palette returns the n (3 to 8) most telling colours of a picture.
func (s *Service) Palette(path string, n int) ([]string, error) {
	if !filepath.IsAbs(path) {
		return nil, core.ValidationError("The picture's path must be absolute", nil)
	}
	if n < MinPalette || n > MaxPalette {
		n = DefaultPalette
	}
	return PaletteOfFile(context.Background(), path, n)
}

// NotePreview reads the title and first lines of a note in <library>/Notes.
func (s *Service) NotePreview(path string) (NotePreview, error) {
	lib := s.m.library()
	if lib == "" {
		return NotePreview{}, core.Errorf(core.CodeInternal, "No library folder is set")
	}
	return ReadNotePreview(filepath.Join(lib, NotesSubdir), path)
}

// NotesDir is the folder notes live in (for the picker).
func (s *Service) NotesDir() string {
	if lib := s.m.library(); lib != "" {
		return filepath.Join(lib, NotesSubdir)
	}
	return ""
}

// SaveExport stores the rendered board picture (PNG, base64) in <library>/Boards.
func (s *Service) SaveExport(id, pngBase64 string) (core.Output, error) {
	return s.m.SaveExport(context.Background(), id, pngBase64)
}

// SaveThumb stores the board's thumbnail (JPEG, base64).
func (s *Service) SaveThumb(id, jpegBase64 string) error {
	return s.m.SaveThumb(context.Background(), id, jpegBase64)
}

// Defaults are the options of an "Add to board" job.
func (s *Service) Defaults() Options { return DefaultOptions() }

// Enqueue adds files and links to a board as one job.
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error) {
	if s.m.cfg.Jobs == nil {
		return nil, core.Errorf(core.CodeInternal, "Jobs aren't available")
	}
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, fmt.Errorf("marshal options: %w", err)
	}
	return s.m.cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}

// StepShape carries the "Add to board" step's option type into the bindings.
func (s *Service) StepShape() Options { return DefaultOptions() }
