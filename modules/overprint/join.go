package overprint

import (
	"math"

	"toolbox/core/arrange"
)

// joinSplits puts back together, for playing, blocks that read straight on from
// one another: a split made by hand is inaudible until the halves differ (each
// block would otherwise fade out and in at the cut).
func joinSplits(blocks []arrange.Block) []arrange.Block {
	const eps = 1e-6
	plain := func(b arrange.Block) bool {
		return !b.Muted && !b.Loop && !b.Reverse && b.Stage == "" &&
			len(b.Moves) == 0 && len(b.Effects) == 0 && len(b.Gain) == 0 && len(b.Bloom) == 0
	}
	out := make([]arrange.Block, 0, len(blocks))
next:
	for _, b := range blocks {
		if plain(b) {
			for i := range out {
				a := &out[i]
				speed := a.Speed
				if speed == 0 {
					speed = 1
				}
				if plain(*a) && a.Source == b.Source && a.Section == b.Section && a.Lane == b.Lane &&
					a.Speed == b.Speed && a.Shift == b.Shift && a.GainDB == b.GainDB && a.FadeOut == 0 && b.FadeIn == 0 &&
					math.Abs(a.Bar+a.Bars-b.Bar) < eps && math.Abs(a.Offset+a.Bars*speed-b.Offset) < eps {
					a.Bars += b.Bars
					a.FadeOut = b.FadeOut
					continue next
				}
			}
		}
		out = append(out, b)
	}
	return out
}
