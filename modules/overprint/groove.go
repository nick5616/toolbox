package overprint

import (
	"math"

	"toolbox/core/arrange"
	"toolbox/core/arrange/warp"
)

// The groove and the levels of one print. Both are laid over the blocks when
// the print is heard, so both can be taken off again.

func laneMix(p Print, source string) LaneMix {
	for _, m := range p.Mix {
		if m.Source == source {
			return m
		}
	}
	return LaneMix{Source: source}
}

// swingOn is the swing a lane gets, and the slice it swings in.
func swingOn(p Print, source string, role arrange.Role) (float64, int) {
	if p.Swing <= 0 {
		return 0, 0
	}
	switch g := laneMix(p, source).Groove; {
	case g == "straight", g == "" && isVoice(role):
		return 0, 0
	}
	grid := p.SwingGrid
	if grid != 8 {
		grid = 16
	}
	return math.Min(1, p.Swing), grid
}

// swungBar is where a hit written at bar falls in the groove.
func swungBar(bar, swing float64, grid int) float64 {
	n := bar * float64(grid)
	k := math.Round(n)
	if math.Abs(n-k) > 0.35 || int64(k)%2 == 0 {
		return bar
	}
	return bar + warp.Late(swing)/float64(grid)
}
