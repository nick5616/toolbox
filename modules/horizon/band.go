package horizon

import (
	"math"
	"slices"
	"sort"

	"toolbox/core/arrange"
)

// Parts that were made together (one idea, the stems of one song) are arranged
// as a band: the stroke says how many of them play in each eight bars and how
// loud, they come in and leave in one settled order, and at the top everyone is
// there. Nothing is picked by chance, so the song has a shape you can hear.

// band reports whether every loop belongs with every other.
func (g *grower) band() bool {
	if len(g.loops) < 2 {
		return false
	}
	for i, a := range g.loops {
		for _, b := range g.loops[i+1:] {
			if !slices.Contains(a.part.Friends, b.part.ID) && !slices.Contains(b.part.Friends, a.part.ID) {
				return false
			}
		}
	}
	return true
}

// entry is the order parts come in as the land rises: the bed, the voice, the
// low end, the drums last.
func entry(k kind) int {
	switch k {
	case kBed, kTexture:
		return 0
	case kSung:
		return 1
	case kLead:
		return 2
	case kBass:
		return 3
	}
	return 4
}

// layers decides who plays in each phrase.
func (g *grower) layers(loud map[string]float64) {
	n := len(g.loops)
	order := make([]int, n)
	for i := range order {
		order[i] = i
	}
	// Among equals the quieter sound is the more intimate one, so it leads.
	sort.SliceStable(order, func(a, b int) bool {
		x, y := g.loops[order[a]], g.loops[order[b]]
		if entry(x.kind) != entry(y.kind) {
			return entry(x.kind) < entry(y.kind)
		}
		return loud[x.part.ID] < loud[y.part.ID]
	})
	since, last := 0, -1
	for i := range g.n {
		want := 1 + int(clamp((g.h[i]-0.2)/0.5, 0, 1)*float64(n-1)+0.5)
		if want == last {
			since++
		} else {
			since, last = 0, want
		}
		for k := range g.present[i] {
			g.present[i][k] = false
		}
		for j := range want {
			g.present[i][order[j]] = true
		}
		// A long level stretch still changes: every third phrase the newest
		// voice hands over to one that was waiting.
		if want > 1 && want < n && since%3 == 2 {
			g.present[i][order[want-1]] = false
			g.present[i][order[want]] = true
		}
	}
}

// bandGain is the level the height asks for: about twelve decibels from the
// lowest ground to the top.
func bandGain(h float64) float64 {
	db := clamp((h-0.8)*18, -11, 0)
	return float64(int(db*10-0.5)) / 10
}

func loudness(tracks map[string]*arrange.Track) map[string]float64 {
	out := map[string]float64{}
	for id, t := range tracks {
		if t != nil {
			out[id] = t.Loudness
		}
	}
	return out
}

// breathe moves a voice's cuts outwards or inwards, a beat at a time and up to
// a whole phrase, until both fall between lines: better early or late than
// missing from the chorus.
func (g *grower) breathe(others []arrange.Block, b arrange.Block) (arrange.Block, bool) {
	b.Moves = []arrange.Move{}
	set := append(append([]arrange.Block{}, others...), b)
	for reach := 0.25; reach <= 8; reach += 0.25 {
		for other := 0.0; other <= reach; other += 0.25 {
			for _, d := range [][2]float64{{-reach, other}, {reach, other}, {-other, reach}, {other, reach}, {-reach, -other}, {reach, -other}, {-other, -reach}, {other, -reach}} {
				start := math.Max(0, b.Bar+d[0])
				end := math.Min(g.bars, b.Bar+b.Bars+d[1])
				offset := b.Offset + start - b.Bar
				if end-start < 4 || offset < 0 {
					continue
				}
				c := b
				c.Bar, c.Bars, c.Offset = start, end-start, offset
				// the curves were drawn for the old length
				c.Gain, c.Bloom = shiftCurve(b.Gain, start-b.Bar, c.Bars), shiftCurve(b.Bloom, start-b.Bar, c.Bars)
				set[len(set)-1] = c
				if g.check.Legal(set, len(set)-1) {
					return c, true
				}
			}
		}
	}
	return b, false
}

// shiftCurve keeps a curve's points on the same bars of the song when a block's
// start moves by d bars.
func shiftCurve(c []arrange.CurvePoint, d, bars float64) []arrange.CurvePoint {
	out := []arrange.CurvePoint{}
	for _, p := range c {
		p.At = clamp(p.At-d, 0, bars)
		if n := len(out); n > 0 && out[n-1].At == p.At {
			out[n-1] = p
			continue
		}
		out = append(out, p)
	}
	return out
}

// swell reads the whole stems together: for each bar of the song, how far it
// is above (or below) the song's usual level.
func swell(loops []voice, tracks map[string]*arrange.Track) []float64 {
	var power []float64
	for _, v := range loops {
		t := tracks[v.part.ID]
		if t == nil || v.part.Bars < longPart || len(t.Energy) == 0 {
			continue
		}
		// Energy is 0..1 over 36 dB under the file's loudest bar.
		own, mean := make([]float64, len(t.Energy)), 0.0
		for i, e := range t.Energy {
			own[i] = math.Pow(10, 3.6*(float64(e)-1))
			mean += own[i] / float64(len(t.Energy))
		}
		if mean <= 0 {
			continue
		}
		for len(power) < len(own) {
			power = append(power, 0)
		}
		for i, p := range own {
			power[i] += math.Pow(10, t.Loudness/10) * p / mean
		}
	}
	usual := 0.0
	for _, p := range power {
		usual += p / float64(len(power))
	}
	for i, p := range power {
		power[i] = clamp(10*math.Log10(p/usual+1e-9), -9, 4)
	}
	return power
}

// swellAt is the swell over the four bars from a bar of the song.
func (g *grower) swellAt(bar float64) float64 {
	sum, n := 0.0, 0
	for i := int(bar); i < int(bar)+4; i++ {
		if i >= 0 && i < len(g.swell) {
			sum, n = sum+g.swell[i], n+1
		}
	}
	if n == 0 {
		return 0
	}
	return sum / float64(n)
}
