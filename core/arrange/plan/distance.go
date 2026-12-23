package plan

import (
	"math"
	"slices"
	"strconv"

	"toolbox/core/arrange"
)

// signature is a version flattened for comparing: bar by bar, which parts
// play and how.
type signature struct {
	parts  int
	bars   int
	on     []bool    // bars × parts
	bloom  []float32 // bars × parts, dial over 4
	stage  []uint8   // bars × parts: 0 dial, else an off-dial stage or speed
	energy []float32 // per bar, 0..1 of everything at once
	source []bool    // per part: used at all
	moves  []string
}

func stageCode(b *arrange.Block) uint8 {
	c := uint8(0)
	switch b.Stage {
	case arrange.StagePressed:
		c = 1
	case arrange.StageRoots:
		c = 2
	case arrange.StageGoneToSeed:
		c = 3
	}
	if b.Speed != 0 && b.Speed != 1 {
		c += 4
		if b.Speed > 1 {
			c += 4
		}
	}
	if b.Reverse {
		c += 16
	}
	return c
}

func (s *session) signature(blocks []arrange.Block, bars float64, moves []string) *signature {
	n, m := int(math.Ceil(bars-1e-9)), len(s.parts)
	g := &signature{parts: m, bars: n, on: make([]bool, n*m), bloom: make([]float32, n*m), stage: make([]uint8, n*m), energy: make([]float32, n), source: make([]bool, m), moves: moves}
	full := 0.0
	for _, p := range s.parts {
		full += classWeight[p.class]
	}
	for k := range blocks {
		b := &blocks[k]
		i := slices.IndexFunc(s.parts, func(x partInfo) bool { return x.src.ID == b.Source })
		if i < 0 || b.Muted {
			continue
		}
		g.source[i] = true
		from := int(math.Floor(b.Bar - s.r.From + 0.5))
		to := int(math.Ceil(b.Bar + b.Bars - s.r.From - 0.5))
		if s.parts[i].class == ClassHit {
			to = from + 1
		}
		for x := max(0, from); x < min(n, to); x++ {
			at := float64(x) + 0.5 + s.r.From - b.Bar
			dial := valueAt(b.Bloom, at, arrange.DialBloom)
			db := valueAt(b.Gain, at, 0) + b.GainDB
			silent := false
			for _, mv := range b.Moves {
				if mv.Kind == arrange.MoveDropOut && at >= mv.At && at < mv.At+mv.Bars {
					silent = true
				}
			}
			if silent {
				continue
			}
			j := x*m + i
			g.on[j] = true
			g.bloom[j] = float32(dial / 4)
			g.stage[j] = stageCode(b)
			loud := 0.35 + 0.65*dial/3
			switch b.Stage {
			case arrange.StagePressed:
				loud = 0.35
			case arrange.StageRoots:
				loud = 0.3
			case arrange.StageGoneToSeed:
				loud = 0.45
			}
			g.energy[x] += float32(classWeight[s.parts[i].class] * loud * math.Pow(10, math.Min(0, db)/20) / math.Max(full, 1e-9))
		}
	}
	return g
}

func (g *signature) key() uint64 {
	h := uint64(1469598103934665603)
	add := func(v uint64) { h = (h ^ v) * 1099511628211 }
	add(uint64(g.bars))
	for j, on := range g.on {
		if on {
			add(uint64(j)<<16 | uint64(g.stage[j])<<8 | uint64(math.Round(float64(g.bloom[j])*16)))
		}
	}
	for _, m := range g.moves {
		add(hashOf(m))
	}
	return h
}

// Distance is how different two versions of one stretch sound, 0..1: which
// parts play when (0.35), their Bloom and stages (0.2), which sounds are used
// (0.1), which moves (0.15) and the energy curve (0.2).
func Distance(a, b Candidate) float64 {
	x, y := a.sig, b.sig
	if x == nil || y == nil || x.parts != y.parts {
		return 1
	}
	m := x.parts
	n := max(x.bars, y.bars)
	var when, union, bloom, both, energy float64
	for bar := range n {
		var ea, eb float32
		if bar < x.bars {
			ea = x.energy[bar]
		}
		if bar < y.bars {
			eb = y.energy[bar]
		}
		energy += math.Abs(float64(ea - eb))
		for i := range m {
			j := bar*m + i
			p, q := bar < x.bars && x.on[j], bar < y.bars && y.on[j]
			if !p && !q {
				continue
			}
			union++
			if p != q {
				when++
				continue
			}
			both++
			d := math.Abs(float64(x.bloom[j]-y.bloom[j])) * 2.5
			if x.stage[j] != y.stage[j] {
				d = 1
			}
			bloom += math.Min(1, d)
		}
	}
	if union > 0 {
		when /= union
	}
	if both > 0 {
		bloom /= both
	}
	energy = math.Min(1, energy/float64(max(1, n))*4)
	var used, differ float64
	for i := range m {
		if x.source[i] || y.source[i] {
			used++
			if x.source[i] != y.source[i] {
				differ++
			}
		}
	}
	if used > 0 {
		differ /= used
	}
	moves, all := 0.0, 0.0
	for _, mv := range x.moves {
		all++
		if !slices.Contains(y.moves, mv) {
			moves++
		}
	}
	for _, mv := range y.moves {
		if !slices.Contains(x.moves, mv) {
			all++
			moves++
		}
	}
	if all > 0 {
		moves /= all
	}
	return 0.35*when + 0.2*bloom + 0.1*differ + 0.15*moves + 0.2*energy
}

func (s *session) features(g *signature, blocks []arrange.Block) []float64 {
	f := make([]float64, NumFeatures)
	n, m := g.bars, g.parts
	if n == 0 || m == 0 {
		return f
	}
	var sum, lo, hi, changes, bloom, cells, bmin, bmax, off, speed, voice, pin float64
	lo, bmin = float64(m), 4
	for bar := range n {
		c, sung, same := 0.0, false, s.in.Pin != nil
		for i := range m {
			j := bar*m + i
			on := g.on[j]
			if on {
				c++
				cells++
				v := float64(g.bloom[j]) * 4
				bloom += v
				bmin, bmax = math.Min(bmin, v), math.Max(bmax, v)
				if g.stage[j]&3 != 0 {
					off++
				}
				if g.stage[j]&12 != 0 {
					speed++
				}
				sung = sung || s.parts[i].class == ClassSung
			}
			if bar > 0 && on != g.on[j-m] {
				changes++
			}
			if same && on != slices.Contains(s.in.Pin.Parts, s.parts[i].src.ID) {
				same = false
			}
		}
		sum += c
		lo, hi = math.Min(lo, c), math.Max(hi, c)
		if sung {
			voice++
		}
		if same {
			pin++
		}
	}
	gap, moves := 0.0, 0.0
	for _, b := range blocks {
		moves += float64(len(b.Moves))
		for _, mv := range b.Moves {
			if mv.Kind == arrange.MoveDropOut {
				gap += mv.Bars / float64(max(1, m))
			}
		}
	}
	half := max(1, n/4)
	var head, tail float64
	for i := range half {
		head += float64(g.energy[i])
		tail += float64(g.energy[n-1-i])
	}
	f[0] = sum / float64(n*m)
	f[1] = math.Max(0, hi-lo) / float64(m)
	f[2] = math.Min(1, changes/float64(n)*8/4)
	if cells > 0 {
		f[3], f[4] = bloom/cells/4, math.Max(0, bmax-bmin)/4
		f[7], f[9] = off/cells, speed/cells
	}
	f[5] = clamp(0.5+(tail-head)/float64(half), 0, 1)
	f[6] = math.Min(1, moves/float64(n)*8/4)
	f[8] = math.Min(1, gap/float64(n))
	f[10] = voice / float64(n)
	f[11] = math.Min(1, float64(n)/64)
	f[12] = pin / float64(n)
	f[13] = math.Min(1, float64(len(g.moves))/6)
	return f
}

// Pick chooses n versions that differ most from each other, leaning towards
// what fits the stroke and the taste. Every third one is chosen without asking
// taste at all, from the half it likes least.
func Pick(cands []Candidate, n int, taste Taste) []Candidate {
	return PickBeside(nil, cands, n, taste)
}

// PickBeside is Pick, keeping away from versions already chosen.
func PickBeside(chosen, cands []Candidate, n int, taste Taste) []Candidate {
	if taste == nil {
		taste = Neutral{}
	}
	like := make([]float64, len(cands))
	nearest := make([]float64, len(cands))
	for i := range cands {
		like[i] = math.Max(0.01, taste.Weight(cands[i].Features))
		nearest[i] = 1
		for _, c := range chosen {
			nearest[i] = math.Min(nearest[i], Distance(cands[i], c))
		}
	}
	sorted := slices.Clone(like)
	slices.Sort(sorted)
	var middle float64
	if len(sorted) > 0 {
		middle = sorted[len(sorted)/2]
	}
	var out []Candidate
	taken := make([]bool, len(cands))
	for len(out) < n {
		at := len(chosen) + len(out)
		outside := at%3 == 2
		best, most := -1, -1.0
		for i := range cands {
			if taken[i] || (outside && like[i] > middle) {
				continue
			}
			// Restraint: a version that does everything isn't a better one.
			worth := (0.35 + 0.65*cands[i].Fit) * (1 - 0.04*float64(max(0, len(cands[i].Moves)-3)))
			if !outside {
				worth *= like[i]
			}
			v := worth * math.Pow(nearest[i], 1.5)
			if at == 0 {
				// Nothing to differ from yet: the best of them, by the seed's draw.
				v = worth * (0.5 + float64(hashOf(cands[i].Reason, strconv.FormatInt(cands[i].Seed, 10))%1000)/2000)
			}
			if v > most {
				best, most = i, v
			}
		}
		if best < 0 || (nearest[best] <= 0 && at > 0) {
			break
		}
		taken[best] = true
		c := cands[best]
		c.Outside = outside
		out = append(out, c)
		for i := range cands {
			nearest[i] = math.Min(nearest[i], Distance(cands[i], c))
		}
	}
	return out
}
