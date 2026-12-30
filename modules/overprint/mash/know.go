// Package mash makes whole records out of the stems it is given: it finds each
// song's sections and sung stretches, picks a tempo and keys that keep voices
// natural, pairs vocal sections with the backing they fit, and arranges a
// 2:30 to 4:00 song that uses everything. Pure and seeded.
package mash

import (
	"math"
	"slices"
	"sort"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
)

// Stem is one file of a song. Grid is the file's own; Track its analysis.
type Stem struct {
	ID     string
	Role   arrange.Role
	Grid   arrange.Grid
	Track  *arrange.Track
	GainDB float64
}

// Song is one song's stems.
type Song struct {
	ID, Name string
	Stems    []Stem
}

// The parts a stem can play in an arrangement.
const (
	partDrums = iota
	partBass
	partMusic
	partVoice
	partWhole // a mix or instrumental: stands in for the band
)

func partOf(r arrange.Role) int {
	switch r {
	case arrange.RoleDrums:
		return partDrums
	case arrange.RoleBass:
		return partBass
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		return partVoice
	case arrange.RoleFullMix, arrange.RoleInstrumental:
		return partWhole
	}
	return partMusic
}

// Kinds of section.
const (
	Intro  = "intro"
	Verse  = "verse"
	Chorus = "chorus"
	Break  = "break"
	Outro  = "outro"
)

// Sect is a stretch of a song on its own phrase grid, in print bars.
type Sect struct {
	Kind     string
	Bar, Len int
	Voice    float64 // share of its bars somebody sings in
	Energy   float64
	full     [5]float64 // share of bars each part really plays
}

type heard struct {
	at, beats float64 // beats from bar 0
	pc        int
	w         float64
}

type song struct {
	Song
	bars   int
	stems  []Stem // tracks refolded to the print's bars
	length []float64
	parts  [5][]int // stem indexes by part
	voiced []float64
	energy []float64
	on     [5][]bool
	chroma [][12]float64 // per beat, of the harmonic band
	notes  []heard
	gaps   [][2]float64 // breaths of the lead voice, in bars
	Sects  []Sect
	gain   float64
	// fill is how full the band is in each bar (StemWeight summed), fillTop
	// its fullest
	fill    []float64
	fillTop float64
	// partFill is the same for each part, partTop its fullest
	partFill [5][]float64
	partTop  [5]float64
}

func (s *song) sings() bool {
	return slices.ContainsFunc(s.Sects, func(x Sect) bool { return x.Voice >= 0.4 }) && len(s.parts[partVoice]) > 0
}

func (s *song) hasBand() bool {
	return len(s.parts[partDrums])+len(s.parts[partBass])+len(s.parts[partMusic])+len(s.parts[partWhole]) > 0
}

// know reads a song at a print tempo.
func know(in Song, bpm float64) *song {
	s := &song{Song: in}
	for _, st := range in.Stems {
		if st.Track == nil || st.Track.Silent || st.Grid.BPM <= 0 {
			continue
		}
		grid, f := warp.Fold(st.Grid, bpm)
		st.Track, st.Grid = warp.Refold(st.Track, grid, f), grid
		l := tracks.MsBar(grid, st.Track.DurationMs)
		p := partOf(st.Role)
		s.parts[p] = append(s.parts[p], len(s.stems))
		s.stems = append(s.stems, st)
		s.length = append(s.length, l)
		s.bars = max(s.bars, int(math.Floor(l+0.02)))
	}
	n := s.bars
	s.voiced, s.energy, s.chroma = make([]float64, n), make([]float64, n), make([][12]float64, 4*n)
	for p := range s.on {
		s.on[p] = make([]bool, n)
	}
	for i, st := range s.stems {
		t, p := st.Track, partOf(st.Role)
		for b := range n {
			e := tracks.EnergyAt(t, b)
			if e > 0.3 && float64(b) < s.length[i]-0.5 {
				s.on[p][b] = true
			}
			if p != partVoice {
				s.energy[b] += e / math.Max(1, float64(len(s.stems)-len(s.parts[partVoice])))
			}
		}
		if p == partMusic || p == partBass || p == partWhole {
			w := 1.0
			if p == partBass {
				w = 0.6
			}
			for k := 0; k < 4*n && k < len(t.Chroma); k++ {
				for pc := 0; pc < 12 && pc < len(t.Chroma[k]); pc++ {
					s.chroma[k][pc] += w * float64(t.Chroma[k][pc])
				}
			}
		}
	}
	for k := range s.chroma {
		top := 0.0
		for _, v := range s.chroma[k] {
			top = math.Max(top, v)
		}
		if top > 1e-6 {
			for pc := range s.chroma[k] {
				s.chroma[k][pc] /= top
			}
		}
	}
	if v := s.parts[partVoice]; len(v) > 0 {
		s.voice(v[0])
	}
	s.readFill()
	s.sections()
	return s
}

// voice reads the lead voice: where it sings, what notes, where it breathes.
func (s *song) voice(i int) {
	for _, k := range s.parts[partVoice] {
		if s.stems[k].Role == arrange.RoleLeadVocal {
			i = k
		}
	}
	st := s.stems[i]
	t := st.Track
	bar := func(ms float64) float64 { return tracks.MsBar(st.Grid, ms) }
	var lines [][2]float64
	for _, p := range t.Phrases {
		lines = append(lines, [2]float64{bar(p.StartMs), bar(p.EndMs)})
	}
	sort.Slice(lines, func(a, b int) bool { return lines[a][0] < lines[b][0] })
	at := 0.0
	for _, l := range lines {
		if l[0]-at > 0.05 {
			s.gaps = append(s.gaps, [2]float64{at, l[0]})
		}
		at = math.Max(at, l[1])
		for b := max(0, int(l[0])); b < s.bars && float64(b) < l[1]; b++ {
			s.voiced[b] += math.Max(0, math.Min(l[1], float64(b+1))-math.Max(l[0], float64(b)))
		}
	}
	s.gaps = append(s.gaps, [2]float64{at, math.Max(at, float64(s.bars))})
	for b := range s.voiced {
		if len(lines) == 0 && tracks.EnergyAt(t, b) > 0.45 {
			s.voiced[b] = 1
		}
		// a quarter of a bar of singing makes it a sung bar
		s.voiced[b] = math.Min(1, s.voiced[b]*2)
	}
	for _, n := range t.Notes {
		a := bar(n.AtMs) * 4
		beats := bar(n.AtMs+n.Ms)*4 - a
		w := beats * (0.4 + float64(n.Amt))
		if d := math.Abs(a - math.Round(a)); d < 0.2 {
			w *= 1.4 // on the beat
		}
		s.notes = append(s.notes, heard{a, beats, ((int(math.Round(n.Pitch)) % 12) + 12) % 12, w})
	}
}

// phase is where the song's eight-bar phrases begin: where things change.
func (s *song) phase() int {
	level := func(b int) (v [5]float64) {
		for p := range s.on {
			if b >= 0 && b < s.bars && s.on[p][b] {
				v[p] = 1
				// a part of many stems changes when some of them come in
				if top := s.partTop[p]; top > 0 && b < len(s.partFill[p]) {
					v[p] = math.Min(1, s.partFill[p][b]/top)
				}
			}
		}
		return v
	}
	score := [8]float64{}
	for b := 1; b < s.bars; b++ {
		d := 0.0
		for k := range 4 {
			x, y := level(b+k), level(b-1-k)
			for p := range x {
				d += (x[p] - y[p]) / 4 * (x[p] - y[p])
			}
		}
		if b+3 < s.bars && b >= 4 {
			d += 3 * math.Abs(mean(s.energy[b:b+4])-mean(s.energy[b-4:b]))
			d += math.Abs(mean(s.voiced[b:b+4]) - mean(s.voiced[b-4:b]))
		}
		// tracks coming in or out together say exactly where (the windows above
		// blur it over the bars either side)
		if s.fillTop > 0 {
			d += 4 * math.Abs(s.fill[b]-s.fill[b-1]) / s.fillTop
		}
		score[b%8] += math.Abs(d)
	}
	// a turn the analysis heard counts too
	for _, st := range s.stems {
		for _, t := range st.Track.Turns {
			b := int(math.Round(t.Bar))
			if b > 0 {
				score[b%8] += t.Amount * 0.5
			}
		}
	}
	best := 0
	for i := range score {
		if score[i] > score[best]+1e-9 {
			best = i
		}
	}
	return best
}

func mean(v []float64) float64 {
	if len(v) == 0 {
		return 0
	}
	t := 0.0
	for _, x := range v {
		t += x
	}
	return t / float64(len(v))
}

// alike compares two stretches by their harmony, bar for bar, and their tune.
func (s *song) alike(a, b Sect) float64 {
	sim, n := 0.0, 0
	for k := range 4 * min(a.Len, b.Len) {
		sim += cos(s.chroma[4*a.Bar+k][:], s.chroma[4*b.Bar+k][:])
		n++
	}
	if n > 0 {
		sim /= float64(n)
	}
	hist := func(x Sect) (h [12]float64) {
		for _, nt := range s.notes {
			if nt.at >= float64(4*x.Bar) && nt.at < float64(4*(x.Bar+x.Len)) {
				h[nt.pc] += nt.w
			}
		}
		return h
	}
	x, y := hist(a), hist(b)
	return 0.55*sim + 0.45*cos(x[:], y[:])
}

func cos(a, b []float64) float64 {
	var ab, aa, bb, ma, mb float64
	for i := range a {
		ma += a[i] / float64(len(a))
		mb += b[i] / float64(len(a))
	}
	for i := range a {
		x, y := a[i]-ma, b[i]-mb
		ab, aa, bb = ab+x*y, aa+x*x, bb+y*y
	}
	if aa < 1e-9 || bb < 1e-9 {
		return 0
	}
	return ab / math.Sqrt(aa*bb)
}

func (s *song) sections() {
	ph := s.phase()
	start := ph
	if start >= 6 { // nearly a whole phrase of lead-in is a section of its own
		start -= 8
	}
	for b := max(0, start); b+4 <= s.bars; {
		end := b + 8
		if b < ph {
			end = ph + 8
			if ph >= 4 {
				end = ph
			}
		}
		end = min(end, s.bars)
		x := Sect{Bar: b, Len: end - b, Voice: mean(s.voiced[b:end]), Energy: mean(s.energy[b:end])}
		for p := range x.full {
			for k := b; k < end; k++ {
				if s.on[p][k] {
					x.full[p] += 1 / float64(x.Len)
				}
			}
		}
		s.Sects = append(s.Sects, x)
		b = end
	}
	if len(s.Sects) == 0 && s.bars > 0 {
		s.Sects = []Sect{{Bar: 0, Len: s.bars, Voice: mean(s.voiced), Energy: mean(s.energy), full: [5]float64{1, 1, 1, 1, 1}}}
	}
	type ranked struct {
		i     int
		score float64
	}
	var sung []ranked
	top := 0.0
	for _, x := range s.Sects {
		top = math.Max(top, x.Energy)
	}
	for i, x := range s.Sects {
		if x.Voice < 0.4 {
			continue
		}
		rep := 0.0
		for j, y := range s.Sects {
			if i != j && y.Voice >= 0.4 && (j < i-1 || j > i+1) {
				rep = math.Max(rep, s.alike(x, y))
			}
		}
		e := 0.0
		if top > 0 {
			e = x.Energy / top
		}
		sung = append(sung, ranked{i, 0.55*rep + 0.3*e + 0.15*x.Voice})
	}
	sort.SliceStable(sung, func(a, b int) bool { return sung[a].score > sung[b].score })
	for i := range s.Sects {
		switch {
		case s.Sects[i].Voice >= 0.4:
			s.Sects[i].Kind = Verse
		case i == 0:
			s.Sects[i].Kind = Intro
		case i == len(s.Sects)-1:
			s.Sects[i].Kind = Outro
		default:
			s.Sects[i].Kind = Break
		}
	}
	for k, r := range sung {
		if k < max(1, (len(sung)*2+2)/5) {
			s.Sects[r.i].Kind = Chorus
		}
	}
}

// cut is the breath nearest a bar line, so a voice is never cut mid-word: a
// pickup comes with its line and a tail is let out.
func (s *song) cut(bar float64) float64 {
	best, far := bar, math.Inf(1)
	for _, g := range s.gaps {
		lo, hi := g[0]+0.03, g[1]-0.03
		if lo > hi {
			lo, hi = (g[0]+g[1])/2, (g[0]+g[1])/2
		}
		at := math.Max(lo, math.Min(hi, bar))
		if at < bar-1.25 || at > bar+0.75 {
			continue
		}
		if d := math.Abs(at - bar); d < far {
			best, far = at, d
		}
	}
	return math.Max(0, best)
}

// Read is a song as the engine hears it at a tempo: its sections and, bar by
// bar, how much somebody sings. Bars are the print's.
func Read(in Song, bpm float64) ([]Sect, []float64) {
	s := know(in, bpm)
	return s.Sects, s.voiced
}
