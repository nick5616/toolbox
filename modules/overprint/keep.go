package overprint

import (
	"math"
	"slices"

	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
)

// Keep holds through breeding: two parents' stretches added together could be
// far more of a song than either took, so whatever doesn't fit reads again
// from what is already on the sheet.

// span is the stretch of its song a block reads, in the print's bars.
func span(b arrange.Block, length float64) (from, to float64) {
	speed := b.Speed
	if speed <= 0 {
		speed = 1
	}
	n := b.Bars * speed
	if b.Loop {
		loop := b.LoopBars
		if loop <= 0 {
			loop = length - b.Offset
		}
		n = math.Min(n, loop)
	}
	return b.Offset, math.Min(length, b.Offset+n)
}

type spans [][2]float64

func (s spans) covered(from, to float64) float64 {
	n := 0.0
	for _, x := range s {
		n += math.Max(0, math.Min(to, x[1])-math.Max(from, x[0]))
	}
	return n
}

func (s spans) total() (n float64) {
	for _, x := range s {
		n += x[1] - x[0]
	}
	return n
}

func (s spans) add(from, to float64) spans {
	s = append(slices.Clone(s), [2]float64{from, to})
	slices.SortFunc(s, func(a, b [2]float64) int {
		if a[0] < b[0] {
			return -1
		}
		return 1
	})
	out := s[:1]
	for _, u := range s[1:] {
		if last := &out[len(out)-1]; u[0] <= last[1]+1e-9 {
			last[1] = math.Max(last[1], u[1])
		} else {
			out = append(out, u)
		}
	}
	return out
}

func (m *maker) keepWithin(doc Document) {
	keep := doc.Keep
	if keep <= 0 {
		keep = DefaultKeep
	}
	m.p.Blocks = slices.Clone(m.p.Blocks)
	for _, g := range doc.Groups {
		length := g.Bars * warp.Factor(g.Grid.BPM, m.p.BPM)
		if length <= 0 {
			continue
		}
		budget := math.Floor(math.Min(1, keep)*length*4) / 4
		var used spans
		// Locked blocks spend first; the rest in the order they're heard.
		var order []int
		for _, locked := range []bool{true, false} {
			for i, b := range m.p.Blocks {
				if g.has(b.Source) && !b.Muted && m.frozen[b.ID] == locked {
					order = append(order, i)
				}
			}
		}
		for _, i := range order {
			b := &m.p.Blocks[i]
			from, to := span(*b, length)
			if to <= from {
				continue
			}
			if m.frozen[b.ID] || used.total()+(to-from)-used.covered(from, to) <= budget+1e-9 {
				used = used.add(from, to)
				continue
			}
			need := to - from
			best := [2]float64{}
			for _, u := range used {
				// the nearest stretch that's long enough, else the longest
				have, had := u[1]-u[0], best[1]-best[0]
				if (have >= need && (had < need || math.Abs(u[0]-from) < math.Abs(best[0]-from))) || (had < need && have > had) {
					best = u
				}
			}
			switch {
			case best[1]-best[0] >= need-1e-9:
				b.Offset = best[0]
			case best[1] > best[0]:
				b.Offset, b.Loop, b.LoopBars = best[0], true, math.Max(0.25, math.Floor((best[1]-best[0])*4)/4)
			default:
				b.Loop, b.LoopBars = true, math.Max(0.25, budget)
				used = used.add(b.Offset, b.Offset+b.LoopBars)
			}
		}
	}
}
