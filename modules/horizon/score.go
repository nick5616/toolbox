package horizon

import (
	"math"
	"slices"

	"toolbox/core/arrange"
)

// How a document turns into the Score every tool plans, checks and renders.
// The window does the same in tools/horizon/score.ts: change both.

// PathByID returns a path, or nil.
func PathByID(d *Document, id string) *Path {
	for i := range d.Paths {
		if d.Paths[i].ID == id {
			return &d.Paths[i]
		}
	}
	return nil
}

// BlocksOf is a path's song: what its ancestors play before it split off, then
// its own blocks.
func BlocksOf(d *Document, id string) []arrange.Block {
	p := PathByID(d, id)
	if p == nil {
		return nil
	}
	return blocksOf(d, p, map[string]bool{})
}

func blocksOf(d *Document, p *Path, seen map[string]bool) []arrange.Block {
	seen[p.ID] = true
	var out []arrange.Block
	if parent := PathByID(d, p.ParentID); parent != nil && p.AtBar > 0 && !seen[parent.ID] {
		for _, b := range blocksOf(d, parent, seen) {
			if b.Bar >= p.AtBar-1e-9 {
				continue
			}
			b.Bars = math.Min(b.Bars, p.AtBar-b.Bar)
			out = append(out, b)
		}
	}
	return append(out, p.Blocks...)
}

// sourceOf is a part as the renderer sees it.
func sourceOf(p Part) arrange.Source {
	return arrange.Source{
		ID: p.ID, Path: p.Path, Name: p.Name, Role: p.Role, Bars: p.Bars, Grid: p.Grid, Key: p.Key,
		LeaveAs: p.LeaveAs, Friends: p.Friends,
	}
}

// ScoreOf is the active path, ready to play.
func ScoreOf(d *Document) arrange.Score {
	s := arrange.Score{
		TempoBPM: d.TempoBPM, Key: d.Key, Sources: []arrange.Source{}, Blocks: []arrange.Block{},
		Sections: []arrange.Section{}, OnPurpose: d.OnPurpose, Finish: d.Finish, Seed: d.Seed,
	}
	gain, whole := map[string]float64{}, map[string]bool{}
	for _, p := range d.Parts {
		s.Sources = append(s.Sources, sourceOf(p))
		gain[p.ID] = p.GainDB
		whole[p.ID] = p.Bars >= longPart
	}
	for _, b := range BlocksOf(d, d.ActiveID) {
		if _, ok := gain[b.Source]; !ok {
			continue // its sound was taken away
		}
		b.GainDB += gain[b.Source]
		if whole[b.Source] {
			b = asMade(b)
		}
		s.Blocks = append(s.Blocks, b)
		s.Bars = math.Max(s.Bars, b.Bar+b.Bars)
	}
	if p := PathByID(d, d.ActiveID); p != nil {
		s.Bars = math.Max(s.Bars, p.Bars)
		s.Sections = slices.Clone(p.Sections)
	}
	return s
}

// foldTempo reads every part's grid in the octave that stretches it least at
// the piece's tempo: a loop heard at half time would otherwise play at nearly
// twice its speed. For a document without blocks yet. The window's twin is
// foldTempo in frontend/src/tools/horizon/model.ts.
func foldTempo(d *Document) {
	for i := range d.Parts {
		p := &d.Parts[i]
		if p.Bars <= 0 || p.Grid.BPM <= 0 || d.TempoBPM <= 0 || !p.Grid.Steady {
			continue
		}
		for p.Grid.BPM*math.Sqrt2 < d.TempoBPM {
			p.Grid.BPM, p.Bars = p.Grid.BPM*2, p.Bars*2
		}
		for p.Grid.BPM > d.TempoBPM*math.Sqrt2 {
			p.Grid.BPM, p.Bars = p.Grid.BPM/2, p.Bars/2
		}
	}
}

// asMade keeps a whole song or stem as it is: never thinned by Bloom, never
// turned far down by a low stroke (pieces grown before this did both). A grown
// block has a seed above 1; a jam or a chosen stretch keeps its levels.
func asMade(b arrange.Block) arrange.Block {
	if b.Stage == "" {
		b.Bloom = nil
	}
	if len(b.Gain) > 0 && b.Seed > 1 {
		g := slices.Clone(b.Gain)
		for i := range g {
			g[i].V = math.Max(g[i].V, -4)
		}
		b.Gain = g
	}
	return b
}
