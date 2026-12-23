package overprint

import (
	"math"
	"slices"

	"toolbox/core/arrange"
)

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
