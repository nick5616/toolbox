package horizon

import (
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
		if want < n && since%3 == 2 {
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
