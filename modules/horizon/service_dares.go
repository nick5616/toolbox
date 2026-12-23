package horizon

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/modules/horizon/dares"
)

// The window's side of the deck: a card written for the piece, and what
// happened to earlier ones.

var dareMu sync.Mutex

// heardTracks are the analyses of the parts that have one.
func (m *Module) heardTracks(d *Document) map[string]*arrange.Track {
	out := map[string]*arrange.Track{}
	if m.cfg.Work == nil {
		return out
	}
	for _, p := range d.Parts {
		if t, err := m.cfg.Work.Tracks().Track(p.Path); err == nil && t != nil {
			out[p.ID] = t
		}
	}
	return out
}

func dareInput(d *Document, tracks map[string]*arrange.Track, seed int64) dares.Input {
	score := ScoreOf(d)
	in := dares.Input{Bars: score.Bars, Pin: -1, Loud: map[string]float64{}, Seed: seed, Blocks: BlocksOf(d, d.ActiveID)}
	for _, p := range d.Parts {
		in.Parts = append(in.Parts, dares.Part{ID: p.ID, Name: p.Name, Role: p.Role, Bars: p.Bars, LeaveAs: p.LeaveAs})
		if t := tracks[p.ID]; t != nil {
			in.Loud[p.ID] = t.Loudness + p.GainDB
		}
	}
	if path := PathByID(d, d.ActiveID); path != nil {
		in.Sections = path.Sections
	}
	if d.Pin != nil && d.Pin.Bar >= 0 {
		in.Pin = d.Pin.Bar
	}
	score.Blocks = nil
	in.Check = floor.NewChecker(score, tracks)
	return in
}

func (m *Module) dareFile() string { return filepath.Join(m.cfg.StateDir, "horizon-dares.json") }

func (m *Module) dareStats() map[string]dares.Stat {
	out := map[string]dares.Stat{}
	if data, err := os.ReadFile(m.dareFile()); err == nil {
		_ = json.Unmarshal(data, &out)
	}
	return out
}

// DealDare writes a card for the piece, already done. recent are the cards
// just seen, oldest first. Nothing is saved but the fact that it was dealt.
func (s *Service) DealDare(d Document, recent []string) (dares.Dealt, error) {
	in := dareInput(&d, s.m.heardTracks(&d), d.Seed+int64(len(recent))*31+int64(len(d.Dares)))
	dareMu.Lock()
	defer dareMu.Unlock()
	stats := s.m.dareStats()
	// Every deal turns the deck: a card taken back doesn't come straight round again.
	for _, st := range stats {
		in.Seed += int64(st.Dealt)
	}
	card, ok := dares.Deal(in, stats, recent)
	if !ok {
		return dares.Dealt{}, core.ValidationError("Nothing to dare yet. Draw a horizon or add a couple of sounds.", nil)
	}
	st := stats[card.ID]
	st.Dealt++
	stats[card.ID] = st
	s.m.saveDares(stats)
	return card, nil
}

// KeepDare remembers that a card was kept, so it comes up a little more.
func (s *Service) KeepDare(id string) {
	dareMu.Lock()
	defer dareMu.Unlock()
	stats := s.m.dareStats()
	st := stats[id]
	st.Kept++
	stats[id] = st
	s.m.saveDares(stats)
}

func (m *Module) saveDares(stats map[string]dares.Stat) {
	data, err := json.Marshal(stats)
	if err != nil {
		return
	}
	if err := os.MkdirAll(m.cfg.StateDir, 0o755); err != nil {
		return
	}
	tmp := m.dareFile() + ".tmp"
	// taste is nice to have: losing it costs nothing
	if os.WriteFile(tmp, data, 0o644) == nil {
		_ = os.Rename(tmp, m.dareFile())
	}
}

// Breaks are the craft-floor promises the piece's active path breaks.
func (s *Service) Breaks(d Document) []arrange.Break {
	score := ScoreOf(&d)
	out := floor.NewChecker(score, s.m.heardTracks(&d)).Check(score.Blocks)
	if out == nil {
		out = []arrange.Break{}
	}
	return out
}
