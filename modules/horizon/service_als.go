package horizon

import (
	"errors"
	"fmt"
	"math"
	"path/filepath"
	"sort"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/als"
	"toolbox/core/arrange/tracks"
)

// An Ableton set arrives as land: its tracks become parts, its clips become
// stretches, its locators name the ground, and a track whose sound isn't here
// leaves a plot. The set is only read.

// SetTrack is a track of a set that has something on the arrangement.
type SetTrack struct {
	Index int    `json:"index"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Color int    `json:"color"`
	File  string `json:"file"` // the sound that answers to it, "" = none found
}

// SetPreview is what a set holds, before it becomes land.
type SetPreview struct {
	Path   string     `json:"path"`
	Name   string     `json:"name"`
	Live   int        `json:"live"`
	Tempo  float64    `json:"tempo"`
	Bars   float64    `json:"bars"`
	Folder string     `json:"folder"` // where the sounds were found
	Tracks []SetTrack `json:"tracks"`
	Notes  []string   `json:"notes"`
}

func openSet(path string) (*als.Set, error) {
	set, err := als.Open(path)
	switch {
	case errors.Is(err, als.ErrTooBig):
		return nil, core.ValidationError("That set is too big to read", nil)
	case errors.Is(err, als.ErrNotSet):
		return nil, core.ValidationError("That isn't an Ableton Live Set", nil)
	case err != nil:
		return nil, core.Errorf(core.CodeInternal, "Couldn't open that set").WithCause(err)
	}
	return set, nil
}

// onArrangement are the tracks that play on the timeline, or, for a set that
// was never arranged, the ones with session clips.
func onArrangement(set *als.Set) (idx []int, session bool) {
	for i, t := range set.Tracks {
		if t.Kind != als.KindReturn && t.Kind != als.KindGroup && len(t.Clips) > 0 {
			idx = append(idx, i)
		}
	}
	if len(idx) > 0 {
		return idx, false
	}
	for i, t := range set.Tracks {
		if t.Kind != als.KindReturn && t.Kind != als.KindGroup && len(t.Session) > 0 {
			idx = append(idx, i)
		}
	}
	return idx, true
}

// ReadSet reads a set and looks for its sounds: in what was dropped with it
// (beside), else in folders next to the set.
func (s *Service) ReadSet(path string, beside []string) (SetPreview, error) {
	set, err := openSet(path)
	if err != nil {
		return SetPreview{}, err
	}
	out := SetPreview{
		Path: path, Name: strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)),
		Live: set.Live, Tempo: set.Tempo, Bars: math.Ceil(set.End() / 4), Tracks: []SetTrack{}, Notes: []string{},
	}
	var matched map[int]string
	if files := als.Audio(beside); len(files) > 0 {
		matched = als.Match(set, path, files)
		if len(matched) > 0 {
			out.Folder = filepath.Dir(files[0])
		}
	}
	if len(matched) == 0 {
		out.Folder, matched = als.Nearby(set, path)
	}
	idx, session := onArrangement(set)
	for _, i := range idx {
		t := set.Tracks[i]
		out.Tracks = append(out.Tracks, SetTrack{Index: i, Name: t.Name, Kind: t.Kind, Color: t.Color, File: matched[i]})
	}
	if len(out.Tracks) == 0 {
		return SetPreview{}, core.ValidationError("That set has no clips in it", nil)
	}
	if session {
		out.Notes = append(out.Notes, "Nothing is on the arrangement yet, so the session clips stand side by side.")
	}
	if set.SigNum != 4 {
		out.Notes = append(out.Notes, "It isn't in four, so the bar lines will be off.")
	}
	missing := 0
	for _, t := range out.Tracks {
		if t.File == "" {
			missing++
		}
	}
	if missing > 0 {
		out.Notes = append(out.Notes, fmt.Sprintf("No sound for %d of %d tracks. Export with All Individual Tracks and drop the folder on the plots.", missing, len(out.Tracks)))
	}
	return out, nil
}

// LandSet lays a set over a document: partOf says which part (already in the
// document) is the export of each track, by track index. It doesn't save.
func (s *Service) LandSet(d Document, path string, partOf map[int]string) (Document, error) {
	set, err := openSet(path)
	if err != nil {
		return Document{}, err
	}
	seconds := map[string]float64{}
	if s.m.cfg.Work != nil {
		for _, p := range d.Parts {
			if t, err := s.m.cfg.Work.Tracks().Track(p.Path); err == nil && t != nil {
				seconds[p.ID] = t.DurationMs / 1000
			}
		}
	}
	return land(d, set, strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)), partOf, seconds), nil
}

type span struct {
	from, to float64
	muted    bool
}

// merged joins clips that touch: on the scroll a stretch is one thing.
func merged(clips []als.Clip) []span {
	var out []span
	for _, c := range clips {
		s := span{math.Round(c.Start/4*4) / 4, math.Round(c.End/4*4) / 4, c.Disabled}
		if s.to <= s.from {
			continue
		}
		if n := len(out); n > 0 && out[n-1].muted == s.muted && s.from <= out[n-1].to+0.25 {
			out[n-1].to = math.Max(out[n-1].to, s.to)
			continue
		}
		out = append(out, s)
	}
	return out
}

const maxPlots = 48

func land(d Document, set *als.Set, name string, partOf map[int]string, seconds map[string]float64) Document {
	idx, session := onArrangement(set)
	bpm := set.Tempo
	barSec := 240 / bpm
	end := math.Ceil(set.End() / 4)

	// a set with no arrangement: its scenes, eight bars each
	spans := map[int][]span{}
	if session {
		for _, i := range idx {
			for _, c := range set.Tracks[i].Session {
				from := float64(c.Slot * 8)
				spans[i] = append(spans[i], span{from, from + 8, c.Disabled})
				end = math.Max(end, from+8)
			}
		}
	} else {
		for _, i := range idx {
			spans[i] = merged(set.Tracks[i].Clips)
		}
	}
	end = math.Min(maxBars, math.Max(minBars, math.Ceil(end/4)*4))

	byID := map[string]int{}
	for i, p := range d.Parts {
		byID[p.ID] = i
	}
	path := Path{ID: fmt.Sprintf("als%d", len(d.Paths)), Kind: "drawn", Seed: d.Seed, Bars: end, Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Locked: []string{}, Reason: "Read from " + name}
	plots := []Plot{}
	busy := make([]float64, int(end))
	n := 0
	for _, i := range idx {
		t := set.Tracks[i]
		for _, sp := range spans[i] {
			for b := int(sp.from); b < int(math.Ceil(sp.to)) && b < len(busy); b++ {
				if !sp.muted {
					busy[b]++
				}
			}
		}
		k, have := byID[partOf[i]]
		if !have {
			for _, sp := range spans[i] {
				if sp.muted || sp.from >= end || len(plots) >= maxPlots {
					continue
				}
				bars := math.Min(end, sp.to) - sp.from
				role := tracks.GuessRole(t.Name)
				if role == "" {
					role = arrange.RoleMusic
				}
				plots = append(plots, Plot{
					ID: fmt.Sprintf("als-%d-%d", i, len(plots)), Bar: sp.from, Bars: bars, Role: role,
					Note: fmt.Sprintf("“%s” plays here for %g bars. Its sound isn't here: drop it on.", t.Name, bars),
				})
			}
			continue
		}
		part := &d.Parts[k]
		part.Name = t.Name
		if t.Color >= 0 {
			part.Color = t.Color % 8
		}
		sec := seconds[part.ID]
		// An export of the whole arrangement: it starts where the song does, so a
		// stretch reads the file at its own bar.
		whole := !session && sec >= (set.End()/4-1)*barSec
		if whole {
			part.Grid = arrange.Grid{BPM: bpm, Steady: true, Confirmed: true, Confidence: 1}
			part.Bars = math.Round(sec/barSec*4) / 4
		}
		for _, sp := range spans[i] {
			if sp.from >= end {
				continue
			}
			n++
			b := arrange.Block{
				ID: fmt.Sprintf("als-%s-%d", part.ID, n), Source: part.ID, Bar: sp.from, Bars: math.Min(end, sp.to) - sp.from, Muted: sp.muted,
				Gain: []arrange.CurvePoint{}, Bloom: []arrange.CurvePoint{}, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{}, OnPurpose: []arrange.Promise{}, Seed: d.Seed,
			}
			if whole {
				b.Offset = sp.from
			} else {
				b.Loop = true
			}
			path.Blocks = append(path.Blocks, b)
		}
	}
	sort.SliceStable(path.Blocks, func(i, j int) bool { return path.Blocks[i].Bar < path.Blocks[j].Bar })

	gathered := len(d.Horizon) == 0
	// the land's line is how much of the set is playing
	top := 1.0
	for _, v := range busy {
		top = math.Max(top, v)
	}
	d.Horizon = []arrange.Point{}
	for b := 0; b < int(end); b += 4 {
		v := 0.0
		for k := b; k < b+4 && k < len(busy); k++ {
			v = math.Max(v, busy[k])
		}
		d.Horizon = append(d.Horizon, arrange.Point{Bar: float64(b), Height: 0.15 + 0.75*v/top, Density: v / top})
	}
	d.Horizon = append(d.Horizon, arrange.Point{Bar: end, Height: d.Horizon[len(d.Horizon)-1].Height, Density: 0.5})

	marks := set.Marks
	for i, m := range marks {
		from := math.Floor(m.Beat / 4)
		to := end
		if i+1 < len(marks) {
			to = math.Floor(marks[i+1].Beat / 4)
		}
		if to > from && from < end {
			title := m.Name
			if title == "" {
				title = fmt.Sprintf("Marker %d", i+1)
			}
			path.Sections = append(path.Sections, arrange.Section{ID: fmt.Sprintf("als-s%d", i), Name: title, Bar: from, Bars: math.Min(to, end) - from})
		}
	}

	d.TempoBPM = math.Round(bpm*100) / 100
	// loops gathered only to hear the sounds aren't a path anyone walked
	if gathered {
		d.Paths = []Path{}
	}
	d.Paths = append(d.Paths, path)
	d.ActiveID = path.ID
	d.Plots = plots
	d.Pin = nil
	return d
}
