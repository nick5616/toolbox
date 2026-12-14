package boards

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"toolbox/core"
	"toolbox/core/imaging"
	"toolbox/core/par"
	"toolbox/core/projectdocs"
)

// ModuleID is the module's ID; OutputSubdir is where exported pictures go.
const (
	ModuleID     = "boards"
	OutputSubdir = "Boards"
)

// Options are the "Add to board" job's options (also the pipeline step's).
type Options struct {
	// BoardID is the board that gets the tiles.
	BoardID string `json:"boardId"`
	// BoardName names a board to find, or make when none has that name, when
	// BoardID is empty (a pipeline that adds to "Reference" every run).
	BoardName string `json:"boardName"`
	// Palette also adds a swatch of each picture's colours.
	Palette bool `json:"palette"`
}

// DefaultOptions: pick a board in the step editor.
func DefaultOptions() Options { return Options{} }

// Config wires the module (main.go, wiring_mind_boards.go).
type Config struct {
	Store       core.ProjectStore
	ProjectsDir string // <support>/projects
	Outputs     core.OutputStore
	Emitter     core.Emitter
	LibraryDir  func() string
	Jobs        *core.Jobs
}

// Module implements core.Module and core.Chainable.
type Module struct {
	cfg  Config
	docs *projectdocs.Docs
	// mu serialises read-modify-write of a board between a job and a save.
	mu sync.Mutex
}

// New builds the module.
func New(cfg Config) *Module {
	return &Module{cfg: cfg, docs: &projectdocs.Docs{
		Store: cfg.Store, Root: cfg.ProjectsDir, Kind: core.ProjectBoard, Summarize: summarize,
	}}
}

// Register adds the module to the registry.
func Register(reg *core.Registry, m *Module) error { return reg.Register(m) }

// Docs gives other modules read access to boards.
func (m *Module) Docs() *projectdocs.Docs { return m.docs }

func (m *Module) library() string {
	if m.cfg.LibraryDir == nil {
		return ""
	}
	return m.cfg.LibraryDir()
}

// summarize counts tiles and missing files.
func summarize(data string) (items, missing int) {
	var b Board
	if json.Unmarshal([]byte(data), &b) != nil {
		return 0, 0
	}
	var paths []string
	for _, t := range b.Tiles {
		if t.Kind == KindImage || t.Kind == KindVideo || t.Kind == KindAudio || t.Kind == KindNote {
			paths = append(paths, t.Path)
		}
	}
	return len(b.Tiles), projectdocs.MissingPaths(paths...)
}

// Accepts lists what a board takes: pictures, videos, sounds, notes and links.
func Accepts() []string {
	ex := slices.Concat(core.ImageExtensions, core.VideoExtensions, core.AudioExtensions, []string{".md", ".markdown"})
	slices.Sort(ex)
	return slices.Compact(ex)
}

// Descriptor implements core.Module.
func (m *Module) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: ModuleID, Name: "Boards", Icon: "layout-grid", Category: core.CategoryMind,
		Tagline:      "Pin pictures, colours, links and notes on a canvas",
		Description:  "Mood and reference boards on an endless canvas: pictures, video stills, colour swatches, text cards, links, sounds and notes, grouped and joined by arrows. Export the board as a picture.",
		Status:       core.StatusReady,
		Accepts:      core.Accepts{Extensions: Accepts(), URLs: true},
		OutputSubdir: OutputSubdir, Order: 215, MaxConcurrent: 1,
		Interactive: true,
	}
}

// Validate implements core.Module.
func (m *Module) Validate(inputs []string, options json.RawMessage) error {
	o, err := core.DecodeOptionsJSON[Options](options)
	if err != nil {
		return err
	}
	if err := o.validate(); err != nil {
		return err
	}
	if len(inputs) == 0 {
		return core.ValidationError("Give the board something to add", nil)
	}
	if len(inputs) > MaxTiles {
		return core.ValidationError(fmt.Sprintf("A board takes at most %d tiles", MaxTiles), nil)
	}
	for _, in := range inputs {
		if !isLink(in) && KindOfFile(in) == "" {
			return core.ValidationError(fmt.Sprintf("%s can't go on a board", filepath.Base(in)), nil)
		}
	}
	return nil
}

func (o Options) validate() error {
	if o.BoardID == "" && strings.TrimSpace(o.BoardName) == "" {
		return core.ValidationError("Pick a board", map[string]string{"boardId": "Pick a board"})
	}
	return nil
}

func isLink(s string) bool {
	l := strings.ToLower(s)
	return strings.HasPrefix(l, "http://") || strings.HasPrefix(l, "https://")
}

// AddResult is what a finished "Add to board" job reports.
type AddResult struct {
	BoardID string `json:"boardId"`
	Board   string `json:"board"`
	Added   int    `json:"added"`
	Skipped int    `json:"skipped"`
}

// Run implements core.Module: it appends a tile for each input.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[Options](job)
	if err != nil {
		return err
	}
	if err := o.validate(); err != nil {
		return err
	}
	fresh, skipped, err := m.tilesFor(ctx, job.Inputs, o.Palette)
	if err != nil {
		return err
	}
	job.Progress(0.8, "Adding to the board")
	res, err := m.Append(ctx, o, fresh)
	if err != nil {
		return err
	}
	res.Skipped = skipped
	job.SetTitle("Add to " + res.Board)
	return job.SetResult(res)
}

// tilesFor makes a tile for each input (and, with palette, a swatch for each picture).
func (m *Module) tilesFor(ctx context.Context, inputs []string, palette bool) (tiles []Tile, skipped int, err error) {
	type made struct {
		tile  Tile
		ok    bool
		swat  *Tile
	}
	results, err := par.Map(ctx, len(inputs), par.CPUHalf(), func(ctx context.Context, i int) (made, error) {
		in := inputs[i]
		if isLink(in) {
			if !ValidURL(in) {
				return made{}, nil
			}
			return made{tile: LinkTile(in), ok: true}, nil
		}
		var size core.Size
		kind := KindOfFile(in)
		if kind == KindImage {
			size, _ = imaging.Size(in) // unreadable: a default box
		}
		t, ok := FileTile(in, size)
		if !ok {
			return made{}, nil
		}
		r := made{tile: t, ok: true}
		if palette && kind == KindImage {
			if cols, perr := PaletteOfFile(ctx, in, DefaultPalette); perr == nil && len(cols) > 0 {
				sw := SwatchTile(cols, t.Path)
				r.swat = &sw
			}
		}
		return r, nil
	})
	if err != nil {
		return nil, 0, err
	}
	var swatches []Tile
	for _, r := range results {
		if !r.ok {
			skipped++
			continue
		}
		tiles = append(tiles, r.tile)
		if r.swat != nil {
			swatches = append(swatches, *r.swat)
		}
	}
	return append(tiles, swatches...), skipped, nil
}

// Append puts tiles on the board o names (found by ID, or by name and made when
// there is none), below what is there.
func (m *Module) Append(ctx context.Context, o Options, fresh []Tile) (AddResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var (
		id, name string
		doc      Board
	)
	if o.BoardID != "" {
		p, err := m.docs.Load(ctx, o.BoardID)
		if err != nil {
			return AddResult{}, core.Errorf(core.CodeNotFound, "The board isn't there any more. Pick another")
		}
		if err := json.Unmarshal([]byte(p.Data), &doc); err != nil {
			return AddResult{}, fmt.Errorf("decode board %s: %w", p.ID, err)
		}
		id, name = p.ID, p.Name
	} else {
		want := projectdocs.CleanName(o.BoardName)
		list, err := m.cfg.Store.ListProjects(ctx, core.ProjectBoard)
		if err != nil {
			return AddResult{}, err
		}
		for _, p := range list {
			if strings.EqualFold(p.Name, want) {
				if err := json.Unmarshal([]byte(p.Data), &doc); err != nil {
					return AddResult{}, fmt.Errorf("decode board %s: %w", p.ID, err)
				}
				id, name = p.ID, p.Name
				break
			}
		}
		if id == "" {
			doc = NewBoard()
			info, err := m.docs.Create(ctx, want, doc)
			if err != nil {
				return AddResult{}, err
			}
			id, name = info.ID, info.Name
		}
	}
	doc.normalize()
	if len(doc.Tiles)+len(fresh) > MaxTiles {
		return AddResult{}, core.ValidationError(fmt.Sprintf("%s would have more than %d tiles", name, MaxTiles), nil)
	}
	Place(doc.Tiles, fresh)
	doc.Tiles = append(doc.Tiles, fresh...)
	if err := Validate(doc); err != nil {
		return AddResult{}, err
	}
	if _, err := m.docs.Save(ctx, id, name, doc); err != nil {
		return AddResult{}, err
	}
	return AddResult{BoardID: id, Board: name, Added: len(fresh)}, nil
}

// Get returns a board.
func (m *Module) Get(ctx context.Context, id string) (Board, error) {
	b, err := projectdocs.Get[Board](ctx, m.docs, id)
	if err != nil {
		return b, err
	}
	b.normalize()
	return b, nil
}

// Create makes an empty board.
func (m *Module) Create(ctx context.Context, name string) (core.ProjectInfo, error) {
	return m.docs.Create(ctx, name, NewBoard())
}

// Save validates and stores a board.
func (m *Module) Save(ctx context.Context, id, name string, doc Board) (core.ProjectInfo, error) {
	doc.normalize()
	if err := Validate(doc); err != nil {
		return core.ProjectInfo{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.docs.Save(ctx, id, name, doc)
}
