// Package angles gives a remix a point of view (SPEC "Angles"). Each angle is a
// recipe with its own structure. A recipe works on symbols: songs already
// counted in the print's bars, what they are allowed to lend (the Keep dial and
// the keepsakes) and a seed. It never reads audio and never follows an
// original's timeline; the same material gives the same print.
package angles

import (
	"math"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/tracks"
)

// Part is one file of a song, counted in the print's bars.
type Part struct {
	ID    string
	Role  arrange.Role
	Track *arrange.Track
	Bars  float64
}

// Song is one original and what it can lend.
type Song struct {
	ID, Name string
	Voice    []Part
	Drums    []Part
	Bass     []Part
	Melody   []Part
	// Mix is a whole mix or instrumental, standing in only where parts are missing.
	Mix []Part
	// Words are transcribed words in print bars [from, to).
	Words [][2]float64

	bars   float64
	energy []float64
	// lines are the sung stretches in bars, breaths under the floor's gap joined.
	lines [][2]float64
	// used is the material taken from it, as merged [from, to) stretches.
	used   [][2]float64
	budget float64
}

// Band is everything that isn't singing.
func (s *Song) Band() []Part {
	b := slices.Concat(s.Drums, s.Bass, s.Melody)
	if len(b) == 0 {
		return s.Mix
	}
	return b
}

// Rhythm is the drums and bass, or whatever stands in.
func (s *Song) Rhythm() []Part {
	if r := slices.Concat(s.Drums, s.Bass); len(r) > 0 {
		return r
	}
	return s.Band()
}

// Tune is the parts that carry notes.
func (s *Song) Tune() []Part {
	if len(s.Melody) > 0 {
		return s.Melody
	}
	if len(s.Bass) > 0 {
		return s.Bass
	}
	return s.Band()
}

// Sings reports whether there are sung lines to use.
func (s *Song) Sings() bool { return len(s.Voice) > 0 && len(s.lines) > 0 }

// Length is the song's length in print bars.
func (s *Song) Length() float64 { return s.bars }

// Used is how many bars of it have been taken.
func (s *Song) Used() float64 {
	sum := 0.0
	for _, u := range s.used {
		sum += u[1] - u[0]
	}
	return sum
}

// prepare works out the length, the energy and the sung lines.
func (s *Song) prepare() {
	s.bars, s.lines, s.used = 0, nil, nil
	for _, p := range slices.Concat(s.Voice, s.Drums, s.Bass, s.Melody, s.Mix) {
		s.bars = math.Max(s.bars, p.Bars)
	}
	n := int(math.Ceil(s.bars))
	s.energy = make([]float64, n)
	band := s.Band()
	if len(band) == 0 {
		band = s.Voice
	}
	for i := range s.energy {
		for _, p := range band {
			if p.Track != nil {
				s.energy[i] += tracks.EnergyAt(p.Track, i) / float64(len(band))
			}
		}
	}
	if len(s.Voice) == 0 || s.Voice[0].Track == nil {
		return
	}
	tr := s.Voice[0].Track
	last := -1e9
	for _, ph := range tr.Phrases {
		a, b := tracks.MsBar(tr.Grid, ph.StartMs), tracks.MsBar(tr.Grid, ph.EndMs)
		if a < 0 || b <= a {
			continue
		}
		if (ph.StartMs-last) < floor.GapMs && len(s.lines) > 0 {
			s.lines[len(s.lines)-1][1] = b
		} else {
			s.lines = append(s.lines, [2]float64{a, b})
		}
		last = ph.EndMs
	}
}

// loud is the mean energy of [at, at+n).
func (s *Song) loud(at, n float64) float64 {
	sum, k := 0.0, 0
	for i := max(0, int(at)); i < int(math.Ceil(at+n)) && i < len(s.energy); i++ {
		sum += s.energy[i]
		k++
	}
	if k == 0 {
		return 0
	}
	return sum / float64(k)
}

// sung is the share of [at, at+n) with singing, counting only lines that fit.
func (s *Song) sung(at, n float64) float64 {
	sum := 0.0
	for _, l := range s.lines {
		if l[0] >= at-0.5 && l[1] <= at+n+0.5 {
			sum += l[1] - l[0]
		}
	}
	return sum / n
}

// fresh is how much of [from, to) hasn't been taken yet.
func (s *Song) fresh(from, to float64) float64 {
	n := to - from
	for _, u := range s.used {
		if o := math.Min(to, u[1]) - math.Max(from, u[0]); o > 0 {
			n -= o
		}
	}
	return math.Max(0, n)
}

// claim adds [from, to) to what has been taken.
func (s *Song) claim(from, to float64) {
	s.used = append(s.used, [2]float64{from, to})
	slices.SortFunc(s.used, func(a, b [2]float64) int {
		if a[0] < b[0] {
			return -1
		}
		return 1
	})
	out := s.used[:1]
	for _, u := range s.used[1:] {
		if last := &out[len(out)-1]; u[0] <= last[1]+1e-9 {
			last[1] = math.Max(last[1], u[1])
		} else {
			out = append(out, u)
		}
	}
	s.used = out
}

// room is what may still be taken.
func (s *Song) room() float64 { return math.Max(0, s.budget-s.Used()) }

// Frag is a stretch of one song.
type Frag struct {
	Song *Song
	From float64
	Bars float64
}

// To is where it ends.
func (f Frag) To() float64 { return f.From + f.Bars }

func (f Frag) ok() bool { return f.Song != nil && f.Bars > 0 }

// take returns the best n bars of a song by score, spending the budget. When n
// won't fit it takes less; when nothing is left it goes back over what it
// already has.
func (s *Song) take(n float64, score func(at, n float64) float64) Frag {
	n = math.Min(n, math.Max(0.25, math.Floor(s.bars*4)/4))
	for want := n; want >= 0.5; want = math.Floor(want*2) / 4 {
		best, low := Frag{}, math.Inf(-1)
		step := 1.0
		if want < 1 {
			step = 0.5
		}
		for at := 0.0; at+want <= s.bars+1e-9; at += step {
			cost := s.fresh(at, at+want)
			if cost > s.room()+1e-9 {
				continue
			}
			// the same material again is free, and a little less interesting
			v := score(at, want) - 0.05*(1-cost/want)
			if math.Mod(at, 4) == 0 {
				v += 0.04
			}
			if v > low {
				best, low = Frag{s, at, want}, v
			}
		}
		if best.ok() {
			s.claim(best.From, best.To())
			return best
		}
	}
	if len(s.used) > 0 {
		u := s.used[0]
		return Frag{s, u[0], math.Min(n, u[1]-u[0])}
	}
	want := math.Max(0.25, math.Floor(s.budget*4)/4)
	f := Frag{s, 0, math.Min(want, n)}
	s.claim(f.From, f.To())
	return f
}

// takeAt spends the budget on a given stretch, cutting it short if it must.
func (s *Song) takeAt(from, n float64) Frag {
	from = math.Max(0, math.Min(from, math.Max(0, s.bars-0.25)))
	n = math.Min(n, s.bars-from)
	room := s.room()
	if s.fresh(from, from+n) > room+1e-9 {
		n = math.Floor(math.Max(0.25, room)*4) / 4
	}
	if s.fresh(from, from+n) > room+1e-9 {
		return Frag{}
	}
	s.claim(from, from+n)
	return Frag{s, from, n}
}

// lineSpan is line i with the breaths around it: whole words, cut in the gaps.
func (s *Song) lineSpan(i int) (from, to float64) {
	l := s.lines[i]
	from, to = l[0]-0.2, l[1]+0.2
	if i > 0 {
		from = math.Max(from, (s.lines[i-1][1]+l[0])/2)
	}
	if i+1 < len(s.lines) {
		to = math.Min(to, (l[1]+s.lines[i+1][0])/2)
	}
	return math.Max(0, from), math.Min(to, s.bars)
}

// takeLines returns up to n whole lines, the best first, within the budget.
// Lines longer than most bars are skipped.
func (s *Song) takeLines(n int, maxBars float64, score func(at, n float64) float64) []Frag {
	type c struct {
		f Frag
		v float64
	}
	var all []c
	for i := range s.lines {
		from, to := s.lineSpan(i)
		if to-from < 0.25 || to-from > maxBars {
			continue
		}
		all = append(all, c{Frag{s, from, to - from}, score(from, to-from)})
	}
	slices.SortStableFunc(all, func(a, b c) int {
		switch {
		case a.v > b.v+1e-9:
			return -1
		case a.v < b.v-1e-9:
			return 1
		}
		return 0
	})
	var out []Frag
	for _, x := range all {
		if len(out) == n {
			break
		}
		if s.fresh(x.f.From, x.f.To()) > s.room()+1e-9 {
			continue
		}
		s.claim(x.f.From, x.f.To())
		out = append(out, x.f)
	}
	return out
}

// inside are the whole lines that lie in a fragment.
func (s *Song) inside(f Frag) []Frag {
	var out []Frag
	for i := range s.lines {
		from, to := s.lineSpan(i)
		if from >= f.From-0.3 && to <= f.To()+0.3 {
			out = append(out, Frag{s, from, to - from})
		}
	}
	return out
}

// Loose is a loose sound.
type Loose struct {
	ID   string
	Kind string // one-shot | loop | riser | texture | vocal-tag
	Hit  string
	Use  string // must | can | hand
}

// Keepsake is a fragment a person asked to hang on to, in print bars.
type Keepsake struct {
	Song string
	From float64
	Bars float64
}

// Anchor is the moment a print is built around, in print bars of each song.
type Anchor struct {
	A, B       string
	ABar, BBar float64
	Bars       float64
}

// Material is everything a recipe may use.
type Material struct {
	Songs     []*Song
	BPM       float64
	Keep      float64
	Keepsakes []Keepsake
	Anchor    *Anchor
	Sounds    []Loose
	Finish    string
	// Host is the song whose structure is borrowed ("" = none; never the default).
	Host string
	Seed int64
}
