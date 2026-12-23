package overprint

import (
	"math"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// TrackStudy is what the press and the song strips draw of one file, per bar of
// the group's own grid (not folded).
type TrackStudy struct {
	ID    string  `json:"id"`
	Group string  `json:"group"`
	Bars  float64 `json:"bars"`
	// Energy is 0..1 per quarter bar, from the sound's own envelope.
	Energy []float32 `json:"energy"`
	// Sung are the sung stretches in bars.
	Sung    [][2]float64 `json:"sung"`
	Heard   bool         `json:"heard"`
	Missing bool         `json:"missing"`
}

// study draws a track against grid.
func study(g SongGroup, t Track, tr *arrange.Track) TrackStudy {
	out := TrackStudy{ID: t.ID, Group: g.ID, Energy: []float32{}, Sung: [][2]float64{}}
	if tr == nil {
		return out
	}
	out.Heard = true
	grid := trackGrid(g, t)
	if grid.BPM <= 0 {
		grid = arrange.Grid{BPM: 120, Steady: true}
	}
	out.Bars = lengthBars(grid, tr.DurationMs)
	env := tr.Body.Envelope
	n := int(math.Ceil(out.Bars * 4))
	if n > 0 && len(env) > 0 && tr.DurationMs > 0 {
		at := func(q float64) int {
			return int(tracks.BarMs(grid, q/4) / tr.DurationMs * float64(len(env)))
		}
		for i := range n {
			a := max(0, min(at(float64(i)), len(env)-1))
			b := max(a+1, min(at(float64(i+1)), len(env)))
			sum := float32(0)
			for _, v := range env[a:b] {
				sum += v
			}
			v := sum / float32(b-a)
			if tr.Silent {
				v = 0
			}
			out.Energy = append(out.Energy, v)
		}
	}
	if isVoice(t.Role) {
		for _, p := range tr.Phrases {
			out.Sung = append(out.Sung, [2]float64{tracks.MsBar(grid, p.StartMs), tracks.MsBar(grid, p.EndMs)})
		}
	}
	return out
}

// Hit is one drum or note onset.
type Hit struct {
	Ms       float64 `json:"ms"`
	Strength float32 `json:"strength"`
}

// RegisterData is what the registration strips show of one song.
type RegisterData struct {
	Path       string       `json:"path"` // the file the grid is read from
	DurationMs float64      `json:"durationMs"`
	Hits       []Hit        `json:"hits"`
	Found      arrange.Grid `json:"found"` // what the analyzer heard
}

// registerTrack is the file whose hits show a song's time best.
func registerTrack(g SongGroup, look Lookup) (Track, *arrange.Track) {
	ordered := slices.Clone(g.Tracks)
	slices.SortStableFunc(ordered, func(a, b Track) int { return gridRank(a.Role) - gridRank(b.Role) })
	for _, t := range ordered {
		if tr := look(t.Path); tr != nil && !tr.Silent && len(tr.HitsMs) > 8 {
			return t, tr
		}
	}
	for _, t := range ordered {
		if tr := look(t.Path); tr != nil {
			return t, tr
		}
	}
	return Track{}, nil
}

// RegisterOf returns the hits of the song's best file, in the group's time (a
// track's offset taken out).
func RegisterOf(g SongGroup, look Lookup) RegisterData {
	out := RegisterData{Hits: []Hit{}}
	t, tr := registerTrack(g, look)
	if tr == nil {
		return out
	}
	out.Path, out.DurationMs, out.Found = t.Path, tr.DurationMs, tr.Grid
	for i, ms := range tr.HitsMs {
		s := float32(0.6)
		if i < len(tr.HitsAmt) {
			s = tr.HitsAmt[i]
		}
		out.Hits = append(out.Hits, Hit{Ms: ms - t.OffsetMs, Strength: s})
	}
	return out
}
