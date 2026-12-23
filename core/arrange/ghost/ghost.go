// Package ghost is the shape of a finished song, to lay under another like
// tracing paper (SPEC.md "Ghosts"): how loud it is bar by bar, where it turns,
// how long it holds and when everything plays. It carries no audio and no
// notes, and it is never a model of how a song should go.
package ghost

import (
	"fmt"
	"math"
	"slices"
	"sort"

	"toolbox/core/arrange"
)

// Ghost is one song's shape. Bars are the song's own bars.
type Ghost struct {
	Name   string         `json:"name"`
	Bars   float64        `json:"bars"`
	BPM    float64        `json:"bpm"` // 0 = unknown
	Energy []float32      `json:"energy"`
	Full   []float32      `json:"full"` // share of the parts playing
	Turns  []arrange.Turn `json:"turns"`
}

const (
	// A part is playing in a bar when it is within 24 dB of its own loudest
	// (energy is 0..1 over 36 dB).
	on = 1.0 / 3
	// Turns closer than this are one turn.
	apart = 2.0
)

// Make reads a ghost from a song's prepared tracks: its stems, or the one
// file. Stems must share a grid (prepared as a group).
func Make(name string, tracks []*arrange.Track) (Ghost, error) {
	var live []*arrange.Track
	n := 0
	for _, t := range tracks {
		if t != nil && !t.Silent && len(t.Energy) > 0 {
			live = append(live, t)
			n = max(n, len(t.Energy))
		}
	}
	if len(live) == 0 || n < 4 {
		return Ghost{}, fmt.Errorf("there's no song to trace in %q", name)
	}
	g := Ghost{Name: name, Bars: float64(n), BPM: live[0].Grid.BPM, Energy: make([]float32, n), Full: make([]float32, n)}
	power := make([]float64, n)
	for _, t := range live {
		gain := 1.0
		if t.Loudness < 0 && t.Loudness > -70 {
			gain = math.Pow(10, t.Loudness/10)
		}
		for i, e := range t.Energy {
			if e > 0 {
				power[i] += gain * math.Pow(10, (float64(e)-1)*3.6)
			}
		}
	}
	top := slices.Max(power)
	for i, p := range power {
		if p > 0 && top > 0 {
			g.Energy[i] = float32(math.Max(0, 1+10*math.Log10(p/top)/36))
		}
	}
	if len(live) > 1 {
		for _, t := range live {
			for i, e := range t.Energy {
				if float64(e) > on {
					g.Full[i] += 1 / float32(len(live))
				}
			}
		}
	} else {
		// One file: its five bands stand in for parts.
		t := live[0]
		for i := range min(n, len(t.Bands)) {
			for _, b := range t.Bands[i] {
				if b > 0.5 {
					g.Full[i] += 1 / float32(len(t.Bands[i]))
				}
			}
		}
	}
	g.Turns = turnsOf(live, g)
	return g, nil
}

// turnsOf gathers what listening marked, and for stems every entry and exit.
func turnsOf(live []*arrange.Track, g Ghost) []arrange.Turn {
	var all []arrange.Turn
	for _, t := range live {
		all = append(all, t.Turns...)
	}
	if len(live) > 1 {
		for _, t := range live {
			for i := 2; i+1 < len(t.Energy); i++ {
				was := float64(t.Energy[i-1]+t.Energy[i-2]) / 2
				now := float64(t.Energy[i]+t.Energy[i+1]) / 2
				before, after := float64(t.Energy[i-1]) > on, float64(t.Energy[i]) > on
				switch {
				case !before && after && now-was > 0.25:
					all = append(all, arrange.Turn{Bar: float64(i), Amount: now - was, Kind: "enter"})
				case before && !after && was-now > 0.25:
					all = append(all, arrange.Turn{Bar: float64(i), Amount: was - now, Kind: "leave"})
				}
			}
		}
	}
	sort.SliceStable(all, func(a, b int) bool { return all[a].Amount > all[b].Amount })
	out := []arrange.Turn{}
	for _, t := range all {
		if t.Bar <= 0 || t.Bar >= g.Bars || slices.ContainsFunc(out, func(x arrange.Turn) bool { return math.Abs(x.Bar-t.Bar) < apart }) {
			continue
		}
		t.Amount = math.Min(1, t.Amount)
		out = append(out, t)
	}
	sort.Slice(out, func(a, b int) bool { return out[a].Bar < out[b].Bar })
	return out
}

// Holds are the stretches between turns, in bars, in order.
func (g Ghost) Holds() []float64 {
	var out []float64
	at := 0.0
	for _, t := range g.Turns {
		if t.Bar > at && t.Bar < g.Bars {
			out = append(out, t.Bar-at)
			at = t.Bar
		}
	}
	return append(out, g.Bars-at)
}

// Longest is the longest it goes without a turn, in bars.
func (g Ghost) Longest() float64 { return slices.Max(g.Holds()) }

// Stats are several ghosts side by side. They disagree, and that's the point.
type Stats struct {
	Songs []Song   `json:"songs"`
	Lines []string `json:"lines"` // plain sentences about how they differ
}

// Song is one ghost's numbers. Shares are 0..1 of the way through the song.
type Song struct {
	Name    string  `json:"name"`
	Bars    float64 `json:"bars"`
	Turns   int     `json:"turns"`
	Longest float64 `json:"longest"` // bars without a turn
	Seconds float64 `json:"seconds"` // the same in seconds (0 = tempo unknown)
	// FirstFull is where everything first plays at once (-1 = never), and
	// FullShare how much of the song it does.
	FirstFull float64 `json:"firstFull"`
	FullShare float64 `json:"fullShare"`
	Loudest   float64 `json:"loudest"` // where the loudest four bars are
}

func (g Ghost) song() Song {
	s := Song{Name: g.Name, Bars: g.Bars, Turns: len(g.Turns), Longest: g.Longest(), FirstFull: -1}
	if g.BPM > 0 {
		s.Seconds = s.Longest * 240 / g.BPM
	}
	var top float32
	for _, f := range g.Full {
		top = max(top, f)
	}
	for i, f := range g.Full {
		if top > 0 && f >= top-1e-3 {
			if s.FirstFull < 0 {
				s.FirstFull = float64(i) / g.Bars
			}
			s.FullShare += 1 / g.Bars
		}
	}
	best := -1.0
	for i := range g.Energy {
		v := mean(g.Energy, i, i+4)
		if v > best+1e-6 {
			best, s.Loudest = v, float64(i)/g.Bars
		}
	}
	return s
}

// Compare sets ghosts side by side.
func Compare(ghosts []Ghost) Stats {
	out := Stats{Songs: []Song{}, Lines: []string{}}
	for _, g := range ghosts {
		if g.Bars > 0 {
			out.Songs = append(out.Songs, g.song())
		}
	}
	if len(out.Songs) < 2 {
		return out
	}
	ends := func(f func(Song) float64) (lo, hi Song) {
		lo, hi = out.Songs[0], out.Songs[0]
		for _, s := range out.Songs {
			if f(s) < f(lo) {
				lo = s
			}
			if f(s) > f(hi) {
				hi = s
			}
		}
		return lo, hi
	}
	if lo, hi := ends(func(s Song) float64 { return float64(s.Turns) }); lo.Turns != hi.Turns {
		out.Lines = append(out.Lines, fmt.Sprintf("“%s” turns %d times. “%s” turns %d.", hi.Name, hi.Turns, lo.Name, lo.Turns))
	}
	if lo, hi := ends(func(s Song) float64 { return s.Longest }); hi.Longest-lo.Longest >= 4 {
		out.Lines = append(out.Lines, fmt.Sprintf("“%s” stays put for %.0f bars. “%s” never more than %.0f.", hi.Name, hi.Longest, lo.Name, lo.Longest))
	}
	if lo, hi := ends(func(s Song) float64 { return s.Loudest }); hi.Loudest-lo.Loudest >= 0.15 {
		out.Lines = append(out.Lines, fmt.Sprintf("The loudest bit is %.0f%% of the way through “%s” and %.0f%% through “%s”.", lo.Loudest*100, lo.Name, hi.Loudest*100, hi.Name))
	}
	if lo, hi := ends(func(s Song) float64 { return s.FullShare }); hi.FullShare-lo.FullShare >= 0.15 {
		out.Lines = append(out.Lines, fmt.Sprintf("Everything plays for %.0f%% of “%s” and %.0f%% of “%s”.", hi.FullShare*100, hi.Name, lo.FullShare*100, lo.Name))
	}
	if len(out.Lines) > 0 {
		out.Lines = append(out.Lines, "They disagree. So can you.")
	}
	return out
}

func mean(v []float32, from, to int) float64 {
	from, to = max(0, from), min(len(v), to)
	if to <= from {
		return 0
	}
	s := 0.0
	for _, x := range v[from:to] {
		s += float64(x)
	}
	return s / float64(to-from)
}

// span is the quietest (by a twentieth) and loudest bar.
func (g Ghost) span() (lo, hi float64) {
	v := slices.Clone(g.Energy)
	slices.Sort(v)
	if len(v) == 0 {
		return 0, 0
	}
	return float64(v[len(v)/20]), float64(v[len(v)-1])
}

// height turns an energy into a stroke height. A song with a range fills the
// scroll; a flat one stays flat.
func (g Ghost) height(e float64) float64 {
	lo, hi := g.span()
	if hi-lo < 0.2 {
		return math.Max(0.05, math.Min(1, 0.7+e-(lo+hi)/2))
	}
	return math.Max(0.05, math.Min(1, 0.15+0.85*(e-lo)/(hi-lo)))
}

// Lean is the stroke that follows a ghost, four bars at a time. bars is the
// piece's length (0 = the ghost's). With stretch the whole ghost is drawn over
// the whole piece; without, it goes bar for bar and stops where either ends.
func Lean(g Ghost, bars float64, stretch bool) []arrange.Point {
	n := int(g.Bars)
	if n == 0 || len(g.Energy) < n || len(g.Full) < n {
		return []arrange.Point{}
	}
	if bars <= 0 {
		bars = g.Bars
	}
	scale := 1.0
	if stretch {
		scale = bars / g.Bars
	}
	end := math.Min(bars, g.Bars*scale)
	out := []arrange.Point{}
	for i := 0; i < n && float64(i)*scale < end-1e-9; i += 4 {
		p := arrange.Point{
			Bar:     float64(i) * scale,
			Height:  math.Round(g.height(mean(g.Energy, i, i+4))*100) / 100,
			Density: math.Round(mean(g.Full, i, i+4)*100) / 100,
		}
		last := p
		last.Bar = math.Min(end, float64(min(n, i+4))*scale)
		if i+4 < n && last.Bar < end-1e-9 {
			last.Bar -= 0.25
		}
		out = append(out, p, last)
	}
	return out
}

// Betrayed is the ghost doing the opposite from a bar on: it turns where the
// song held, holds where it turned, and is quiet where it was loud.
func Betrayed(g Ghost, from float64) Ghost {
	n := int(g.Bars)
	at := int(math.Max(0, math.Round(from/4)*4))
	out := g
	out.Energy, out.Full = slices.Clone(g.Energy), slices.Clone(g.Full)
	if at >= n || len(g.Energy) < n || len(g.Full) < n {
		out.Turns = slices.Clone(g.Turns)
		return out
	}
	out.Turns = []arrange.Turn{}
	for _, t := range g.Turns {
		if t.Bar < float64(at) {
			out.Turns = append(out.Turns, t)
		}
	}
	// New turns go in the middles of what the song held.
	edges := []int{at}
	start := 0
	for _, h := range g.Holds() {
		z := start + int(h)
		step := 8
		if h >= 32 {
			step = 16
		}
		if h >= 8 {
			first := start + step
			if int(h) <= step {
				first = start + int(h)/2/4*4
			}
			for x := first; x <= z-4; x += step {
				if y := x / 4 * 4; y > edges[len(edges)-1] && !g.turnsAt(y) {
					edges = append(edges, y)
				}
			}
		}
		start = z
	}
	edges = append(edges, n)
	lo, hi := g.span()
	var full float32
	for _, f := range g.Full {
		full = max(full, f)
	}
	prev := mean(g.Energy, at-4, at)
	if at == 0 {
		prev = -1
	}
	for k := 0; k+1 < len(edges); k++ {
		a, z := edges[k], edges[k+1]
		v := math.Max(0.1, math.Min(1, lo+hi-mean(g.Energy, a, z)))
		if prev >= 0 && math.Abs(v-prev) < 0.2 {
			// A turn has to be heard.
			if prev > (lo+hi)/2 {
				v = math.Max(0.1, prev-0.25)
			} else {
				v = math.Min(1, prev+0.25)
			}
		}
		share := math.Max(0.2, math.Min(1, float64(full)+0.2-mean(g.Full, a, z)))
		for i := a; i < z; i++ {
			out.Energy[i], out.Full[i] = float32(v), float32(share)
		}
		if a > 0 {
			kind := "leave"
			if v > prev {
				kind = "enter"
			}
			out.Turns = append(out.Turns, arrange.Turn{Bar: float64(a), Amount: math.Min(1, math.Abs(v-prev)*2), Kind: kind})
		}
		prev = v
	}
	return out
}

func (g Ghost) turnsAt(bar int) bool {
	return slices.ContainsFunc(g.Turns, func(t arrange.Turn) bool { return math.Abs(t.Bar-float64(bar)) < 4 })
}
