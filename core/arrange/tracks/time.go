package tracks

import (
	"math"
	"sort"

	"toolbox/core/arrange"
)

// HasGrid reports whether bars mean anything (one-shots and beatless files have none).
func HasGrid(g arrange.Grid) bool { return g.BPM > 0 }

// BarMs is where a bar (fractional; negative before the first downbeat) falls
// in the file. Steady grids are a straight line; others follow BarsMs and carry
// their end bars' length outwards.
func BarMs(g arrange.Grid, bar float64) float64 {
	if g.BPM <= 0 {
		return 0
	}
	length := 240000 / g.BPM
	n := len(g.BarsMs)
	if g.Steady || n < 2 {
		return g.FirstMs + bar*length
	}
	switch {
	case bar <= 0:
		return g.BarsMs[0] + bar*(g.BarsMs[1]-g.BarsMs[0])
	case bar >= float64(n-1):
		return g.BarsMs[n-1] + (bar-float64(n-1))*(g.BarsMs[n-1]-g.BarsMs[n-2])
	}
	i := int(bar)
	return g.BarsMs[i] + (bar-float64(i))*(g.BarsMs[i+1]-g.BarsMs[i])
}

// MsBar is the inverse of BarMs.
func MsBar(g arrange.Grid, ms float64) float64 {
	if g.BPM <= 0 {
		return 0
	}
	length := 240000 / g.BPM
	n := len(g.BarsMs)
	if g.Steady || n < 2 {
		return (ms - g.FirstMs) / length
	}
	i := sort.SearchFloat64s(g.BarsMs, ms) - 1
	i = max(0, min(i, n-2))
	return float64(i) + (ms-g.BarsMs[i])/(g.BarsMs[i+1]-g.BarsMs[i])
}

// Bars is how many bars of the track have energy values.
func Bars(t *arrange.Track) int { return len(t.Energy) }

// Length is the file's length in its own bars from the first downbeat (0
// without a grid). A loop that is 4 bars long returns 4.
func Length(t *arrange.Track) float64 {
	if !HasGrid(t.Grid) {
		return 0
	}
	l := MsBar(t.Grid, t.DurationMs)
	if r := math.Round(l); math.Abs(l-r) < 0.01 {
		return r
	}
	return l
}
