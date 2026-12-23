package overprint

import (
	"math"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
)

// TempoIn is one song as the tempo choice sees it.
type TempoIn struct {
	BPM   float64
	Voice bool // its singing is used: counted double
	Host  bool // the print is pulled towards it
}

// ChooseTempo keeps the largest stretch smallest (SPEC "Tempo and key"), with
// voices counted double. Half and double time cost nothing.
func ChooseTempo(songs []TempoIn) float64 {
	var have []TempoIn
	for _, s := range songs {
		if s.BPM > 0 {
			have = append(have, s)
		}
	}
	if len(have) == 0 {
		return 120
	}
	cost := func(t float64) float64 {
		worst, sum, pull := 0.0, 0.0, 0.0
		for _, s := range have {
			w := 1.0
			if s.Voice {
				w = 2
			}
			off := math.Abs(math.Log(t / (s.BPM * warp.Factor(s.BPM, t))))
			worst = math.Max(worst, w*off)
			sum += w * off
			if s.Host {
				pull += 1.5 * off
			}
		}
		// Between equals (85 or 170) the more usual tempo wins.
		return worst + 0.02*sum + pull + 0.001*math.Abs(math.Log(t/118))
	}
	best, low := 120.0, math.Inf(1)
	for i := 700; i <= 1900; i++ {
		t := float64(i) / 10
		if c := cost(t); c < low {
			best, low = t, c
		}
	}
	// A song's own tempo, when it is as good as anything, is not stretched at all.
	for _, s := range have {
		own := s.BPM * warp.Factor(s.BPM, best)
		if math.Abs(best/own-1) < 0.006 {
			return math.Round(own*1000) / 1000
		}
	}
	return best
}

// overlap is one sung note over one beat of another song's chords.
type overlap struct {
	pc     int
	mask   uint16 // strong pitch classes under it
	dur    float64
	voice  int // group index of the melody
	ground int // group index of the chords
}

// Shifts chooses semitones per group for the least clash between each vocal
// melody and the chords under it, beat by beat over the blocks as they are
// placed. Groups that don't need it stay at 0.
func Shifts(score arrange.Score, trk map[string]*arrange.Track) map[string]float64 {
	src := map[string]arrange.Source{}
	groups := []string{}
	for _, s := range score.Sources {
		src[s.ID] = s
		if s.Group != "" && !slices.Contains(groups, s.Group) {
			groups = append(groups, s.Group)
		}
	}
	slices.Sort(groups)
	sung := make([]bool, len(groups))
	var over []overlap
	for _, v := range score.Blocks {
		vs, t := src[v.Source], trk[v.Source]
		if v.Muted || vs.Group == "" || t == nil || len(t.Notes) == 0 || !isVoice(vs.Role) && vs.Role != arrange.RoleLead {
			continue
		}
		vg := slices.Index(groups, vs.Group)
		sung[vg] = sung[vg] || isVoice(vs.Role)
		for _, g := range score.Blocks {
			gs, gt := src[g.Source], trk[g.Source]
			if g.Muted || gt == nil || gs.Group == "" || gs.Group == vs.Group || !harmonic(gs.Role) || len(gt.Chroma) == 0 {
				continue
			}
			from, to := math.Max(v.Bar, g.Bar), math.Min(v.Bar+v.Bars, g.Bar+g.Bars)
			if to-from <= 0 {
				continue
			}
			gg := slices.Index(groups, gs.Group)
			for _, n := range t.Notes {
				// the note's place on the print's beats
				at := (v.Bar + (tracks.MsBar(t.Grid, n.AtMs) - v.Offset)) * 4
				length := n.Ms / 1000 * score.TempoBPM / 60
				a, b := math.Max(at, from*4), math.Min(at+length, to*4)
				if b <= a {
					continue
				}
				pc := ((int(math.Round(n.Pitch)) % 12) + 12) % 12
				for beat := math.Floor(a); beat < b; beat++ {
					y := int(math.Floor((beat/4 - g.Bar + g.Offset) * 4))
					if g.Loop && gs.Bars > g.Offset {
						loop := g.LoopBars
						if loop <= 0 {
							loop = gs.Bars - g.Offset
						}
						y = int(math.Floor((g.Offset + math.Mod(math.Max(0, beat/4-g.Bar), loop)) * 4))
					}
					if y < 0 || y >= len(gt.Chroma) {
						continue
					}
					if mask := strong(gt.Chroma[y]); mask != 0 {
						over = append(over, overlap{pc, mask, math.Min(b, beat+1) - math.Max(a, beat), vg, gg})
					}
				}
			}
		}
	}
	out := map[string]float64{}
	for _, g := range groups {
		out[g] = 0
	}
	if len(over) == 0 || len(groups) < 2 {
		return out
	}
	total := 0.0
	for _, o := range over {
		total += o.dur
	}
	limit := func(i int) int {
		if sung[i] {
			return 3 // SPEC "Stretching sounds natural"
		}
		return 4
	}
	cur := make([]int, len(groups))
	cost := func() float64 {
		clash := 0.0
		for _, o := range over {
			pc := (o.pc + cur[o.voice] + 144) % 12
			m := rotate(o.mask, cur[o.ground])
			near := uint16(1)<<((pc+1)%12) | uint16(1)<<((pc+11)%12)
			if m&near != 0 && m&(1<<pc) == 0 {
				clash += o.dur
			}
		}
		c := clash / total
		for i, s := range cur {
			w := 0.012
			if sung[i] {
				w = 0.018 // a shifted voice is heard sooner
			}
			c += w * math.Abs(float64(s))
		}
		return c
	}
	best := slices.Clone(cur)
	low := cost()
	if len(groups) <= 4 {
		var walk func(i int)
		walk = func(i int) {
			if i == len(groups) {
				if c := cost(); c < low-1e-9 {
					low, best = c, slices.Clone(cur)
				}
				return
			}
			for s := -limit(i); s <= limit(i); s++ {
				cur[i] = s
				walk(i + 1)
			}
			cur[i] = 0
		}
		walk(0)
	} else {
		for range 3 {
			for i := range groups {
				keep := cur[i]
				for s := -limit(i); s <= limit(i); s++ {
					cur[i] = s
					if c := cost(); c < low-1e-9 {
						low, keep = c, s
					}
				}
				cur[i] = keep
			}
		}
		best = cur
	}
	for i, g := range groups {
		out[g] = float64(best[i])
	}
	return out
}

func strong(row []float32) uint16 {
	top := float32(0)
	for _, v := range row {
		top = max(top, v)
	}
	var mask uint16
	if top > 1e-4 {
		for pc, v := range row {
			if pc < 12 && v >= top*0.5 {
				mask |= 1 << pc
			}
		}
	}
	return mask
}

func rotate(mask uint16, semis int) uint16 {
	semis = ((semis % 12) + 12) % 12
	return (mask<<semis | mask>>(12-semis)) & 0x0fff
}

func isVoice(r arrange.Role) bool {
	return r == arrange.RoleLeadVocal || r == arrange.RoleBackingVocal
}

func harmonic(r arrange.Role) bool {
	switch r {
	case arrange.RoleMusic, arrange.RoleBass, arrange.RoleInstrumental, arrange.RoleFullMix, arrange.RoleTexture:
		return true
	}
	return false
}
