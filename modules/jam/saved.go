package jam

// The personal library of moves (<support>/arrange/moves.json), and what
// Horizon's and Overprint's renderer needs to play one.

import (
	"errors"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

var movesMu sync.Mutex

func (m *Module) movesPath() string { return filepath.Join(m.cfg.StateDir, "moves.json") }

func (m *Module) readMoves() ([]SavedMove, error) {
	list := []SavedMove{}
	err := readJSON(m.movesPath(), &list)
	if errors.Is(err, fs.ErrNotExist) {
		return []SavedMove{}, nil
	}
	if err != nil {
		return nil, internal(err, "Couldn't read your saved moves")
	}
	return list, nil
}

func (m *Module) writeMoves(list []SavedMove) error {
	if err := os.MkdirAll(m.cfg.StateDir, 0o755); err != nil {
		return internal(err, "Couldn't save the move")
	}
	if err := writeJSON(m.movesPath(), list); err != nil {
		return internal(err, "Couldn't save the move")
	}
	return nil
}

// SavedMoves lists the library, newest first.
func (m *Module) SavedMoves() ([]SavedMove, error) {
	movesMu.Lock()
	defer movesMu.Unlock()
	return m.readMoves()
}

// SaveMove adds a move, or replaces the one with its ID. Times are made to
// start at the first gesture.
func (m *Module) SaveMove(s SavedMove) (SavedMove, error) {
	if len(s.Moves) == 0 {
		return s, core.Errorf(core.CodeValidation, "Choose a move first")
	}
	movesMu.Lock()
	defer movesMu.Unlock()
	list, err := m.readMoves()
	if err != nil {
		return s, err
	}
	first, end := math.Inf(1), 0.0
	for _, g := range s.Moves {
		first = math.Min(first, g.StartMs)
		end = math.Max(end, g.StartMs+g.DurationMs)
	}
	moves := slices.Clone(s.Moves)
	for i := range moves {
		moves[i].StartMs -= first
		moves[i].Layer, moves[i].Off = 0, false
	}
	s.Moves = moves
	if s.TempoBPM <= 0 {
		s.TempoBPM = 120
	}
	s.Bars = math.Max(0.25, math.Ceil((end-first)/(240000/s.TempoBPM)*4-1e-6)/4)
	if s.Name = strings.TrimSpace(s.Name); s.Name == "" {
		s.Name = "A move"
	}
	if s.ID == "" {
		s.ID, s.SavedAt = core.NewID(), time.Now().UnixMilli()
	}
	list = slices.DeleteFunc(list, func(x SavedMove) bool { return x.ID == s.ID })
	list = append([]SavedMove{s}, list...)
	return s, m.writeMoves(list)
}

// DeleteMove forgets one.
func (m *Module) DeleteMove(id string) error {
	movesMu.Lock()
	defer movesMu.Unlock()
	list, err := m.readMoves()
	if err != nil {
		return err
	}
	return m.writeMoves(slices.DeleteFunc(list, func(x SavedMove) bool { return x.ID == id }))
}

// Resolve answers render.Input.Saved for a saved move's ID.
func (m *Module) Resolve(ref string) (render.Saved, bool) {
	list, err := m.SavedMoves()
	if err != nil {
		return render.Saved{}, false
	}
	i := slices.IndexFunc(list, func(s SavedMove) bool { return s.ID == ref })
	if i < 0 {
		return render.Saved{}, false
	}
	return renderSaved(list[i]), true
}

// The fader's range in Jam (the registry's "gain").
const faderMin, faderMax = -60.0, 6.0

// renderSaved turns Jam's milliseconds into the renderer's bars. Controls that
// only mean something on a live stage (jumps, tempo, crossfader) are left out.
func renderSaved(s SavedMove) render.Saved {
	barMs := 240000 / s.TempoBPM
	out := render.Saved{Bars: s.Bars, Controls: []render.SavedControl{}}
	for _, g := range s.Moves {
		name := g.Control
		switch {
		case g.Control == "gain" || g.Control == "mute" || g.Control == "filter":
		case strings.HasPrefix(g.Control, "eq."):
			name = "eq3." + strings.TrimPrefix(g.Control, "eq.")
		case strings.Contains(g.Control, "."):
		default:
			continue
		}
		path := g.Curve
		if faithful(g.Curve, g.Raw) {
			path = g.Raw
		}
		curve := make([]arrange.CurvePoint, 0, len(path))
		for _, p := range path {
			v := p.V
			if g.Control == "gain" {
				// The renderer's fader is relative: 1 is where it was.
				rel := (p.V - g.From) * (faderMax - faderMin) // dB against where it began
				v = math.Pow(10, math.Min(0, rel)/40)
				if p.V <= 0 {
					v = 0
				}
			}
			curve = append(curve, arrange.CurvePoint{At: p.T * g.DurationMs / barMs, V: v})
		}
		out.Controls = append(out.Controls, render.SavedControl{
			Control: name, At: g.StartMs / barMs, Bars: math.Max(1.0/64, g.DurationMs/barMs), Curve: curve,
		})
	}
	return out
}
