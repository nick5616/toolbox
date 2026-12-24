package overprint

import (
	"fmt"
	"math"
	"os"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
)

// Lookup returns a prepared file, or nil.
type Lookup func(path string) *arrange.Track

// Built is a print ready to be planned, checked or rendered.
type Built struct {
	Score  arrange.Score
	Tracks map[string]*arrange.Track // by source ID, counted in the print's bars
	Notes  []string
	// Missing are files that aren't there any more.
	Missing []string
	// Marks are where the twists and the swing did something.
	Marks []Mark
	// TwistAt is where every dial of every twist stands, by twist and dial.
	TwistAt map[string]map[string]float64
}

// trackGrid is a track's own grid: the group's, moved by its offset.
func trackGrid(g SongGroup, t Track) arrange.Grid {
	grid := g.Grid
	grid.FirstMs += t.OffsetMs
	if len(grid.BarsMs) > 0 && t.OffsetMs != 0 {
		b := slices.Clone(grid.BarsMs)
		for i := range b {
			b[i] += t.OffsetMs
		}
		grid.BarsMs = b
	}
	return grid
}

// lengthBars is how long a file is in bars of grid.
func lengthBars(grid arrange.Grid, durationMs float64) float64 {
	if grid.BPM <= 0 || durationMs <= 0 {
		return 0
	}
	l := tracks.MsBar(grid, durationMs)
	if r := math.Round(l); math.Abs(l-r) < 0.01 {
		return r
	}
	return math.Max(0, l)
}

// shiftFor is a group's semitones on a print.
func shiftFor(p Print, group string) float64 {
	for _, s := range p.Shifts {
		if s.Group == group {
			return s.Semitones
		}
	}
	return 0
}

// BuildScore turns a print into the Score everything else works on. Grids are
// counted in the print's bars (half and double time don't stretch).
func BuildScore(doc Document, p Print, look Lookup) Built {
	out := Built{Tracks: map[string]*arrange.Track{}, Notes: []string{}, Missing: []string{}}
	p, ideas := brilliant(doc, p, look)
	s := &out.Score
	s.TempoBPM, s.Bars, s.Key, s.Sections, s.OnPurpose, s.Finish, s.Seed = p.BPM, p.Bars, p.Key, p.Sections, doc.OnPurpose, p.Finish, p.Seed
	if s.Finish == "" {
		s.Finish = doc.Finish
	}
	s.Sources, s.Blocks = []arrange.Source{}, []arrange.Block{}
	missing := func(path string) bool {
		if _, err := os.Stat(path); err == nil {
			return false
		}
		if !slices.Contains(out.Missing, path) {
			out.Missing = append(out.Missing, path)
		}
		return true
	}
	used := map[string]bool{}
	for _, b := range p.Blocks {
		used[b.Source] = true
	}
	have := map[string]bool{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			if !used[t.ID] || missing(t.Path) {
				continue
			}
			tr := look(t.Path)
			dur := 0.0
			if tr != nil {
				dur = tr.DurationMs
			}
			own := trackGrid(g, t)
			grid, factor := warp.Fold(own, p.BPM)
			src := arrange.Source{
				ID: t.ID, Path: t.Path, Name: g.Name, Group: g.ID, Role: t.Role, Grid: grid,
				Bars: lengthBars(grid, dur), Key: g.Key, LeaveAs: t.LeaveAs, Friends: []string{},
			}
			if src.Key == "" && tr != nil {
				src.Key = tr.Key
			}
			if t.Role != arrange.RoleDrums {
				src.Shift = shiftFor(p, g.ID)
			}
			tuned(&src, laneMix(p, t.ID))
			src.Swing, src.SwingGrid = swingOn(p, t.ID, t.Role)
			s.Sources = append(s.Sources, src)
			have[t.ID] = true
			if tr != nil {
				out.Tracks[t.ID] = warp.Refold(tr, grid, factor)
			}
		}
	}
	for _, snd := range doc.Sounds {
		if !used[snd.ID] || missing(snd.Path) {
			continue
		}
		tr := look(snd.Path)
		src := arrange.Source{ID: snd.ID, Path: snd.Path, Name: baseStem(snd.Path), Role: soundRole(snd), Key: snd.Key, Friends: []string{}}
		if snd.Kind == "loop" && snd.Grid.BPM > 0 {
			grid, factor := warp.Fold(snd.Grid, p.BPM)
			src.Grid, src.Bars = grid, snd.Bars*factor
			src.Swing, src.SwingGrid = swingOn(p, snd.ID, src.Role)
			tuned(&src, laneMix(p, snd.ID))
			if tr != nil {
				out.Tracks[snd.ID] = warp.Refold(tr, grid, factor)
			}
		} else if tr != nil {
			out.Tracks[snd.ID] = tr
		}
		s.Sources = append(s.Sources, src)
		have[snd.ID] = true
	}
	role := map[string]arrange.Source{}
	for _, src := range s.Sources {
		role[src.ID] = src
	}
	gain := map[string]float64{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			gain[t.ID] = t.GainDB
		}
	}
	for _, snd := range doc.Sounds {
		gain[snd.ID] = snd.GainDB
	}
	for _, b := range p.Blocks {
		if !have[b.Source] {
			continue
		}
		b.GainDB += gain[b.Source] + laneMix(p, b.Source).GainDB
		if role[b.Source].Bars == 0 {
			if late, grid := swingOn(p, b.Source, role[b.Source].Role); late > 0 {
				b.Bar = swungBar(b.Bar, late, grid)
			}
		}
		s.Blocks = append(s.Blocks, b)
	}
	s.Blocks = joinSplits(s.Blocks)
	out.Marks = append(append(ideas, twist(doc, p, &out)...), sauce(p, &out)...)
	tuneScore(doc, p, s)
	roles, groups := map[string]arrange.Role{}, map[string]string{}
	for _, src := range s.Sources {
		roles[src.ID], groups[src.ID] = src.Role, src.Group
	}
	for _, m := range doubles(s.Blocks, roles, groups) {
		me, other := role[m[0]], role[m[1]]
		note := fmt.Sprintf("“%s”: the %s already has that %s in it, so it plays twice there.", me.Name, roleName(me.Role), roleName(other.Role))
		if !slices.Contains(out.Notes, note) {
			out.Notes = append(out.Notes, note)
		}
	}
	return out
}

// doubles are the pairs of sources where a mix plays over a part it already
// contains. It is advice only: what she put there plays.
func doubles(blocks []arrange.Block, role map[string]arrange.Role, group map[string]string) (pairs [][2]string) {
	for _, b := range blocks {
		g := group[b.Source]
		if g == "" || b.Muted || (role[b.Source] != arrange.RoleFullMix && role[b.Source] != arrange.RoleInstrumental) {
			continue
		}
		for _, o := range blocks {
			if o.Muted || group[o.Source] != g || o.Source == b.Source || !Contains(role[b.Source], role[o.Source]) {
				continue
			}
			if o.Bar < b.Bar+b.Bars-1e-6 && o.Bar+o.Bars > b.Bar+1e-6 {
				pairs = append(pairs, [2]string{b.Source, o.Source})
			}
		}
	}
	return pairs
}

// Contains reports whether a file of role mix already holds the sound of role part.
func Contains(mix, part arrange.Role) bool {
	switch mix {
	case arrange.RoleFullMix:
		return part != arrange.RoleFullMix
	case arrange.RoleInstrumental:
		switch part {
		case arrange.RoleDrums, arrange.RoleBass, arrange.RoleMusic, arrange.RoleLead, arrange.RoleTexture:
			return true
		}
	}
	return false
}

func roleName(r arrange.Role) string {
	switch r {
	case arrange.RoleLeadVocal:
		return "lead vocal"
	case arrange.RoleBackingVocal:
		return "backing vocal"
	case arrange.RoleFullMix:
		return "full mix"
	}
	return string(r)
}

func soundRole(s Sound) arrange.Role {
	switch s.Kind {
	case "one-shot":
		return arrange.RoleOneShot
	case "riser":
		return arrange.RoleFX
	case "vocal-tag":
		return arrange.RoleFX
	case "texture":
		return arrange.RoleTexture
	}
	if s.Hit != "" {
		return arrange.RoleDrums
	}
	return arrange.RoleTexture
}
