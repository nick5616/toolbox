package picks

import "math"

// mmrLambda weighs score against distance to what is already chosen.
const mmrLambda = 0.7

// itemScore is §4.4's score: 0.6·Focus + 0.2·Exposure + 0.2·stars/5. An
// unknown Focus or Exposure counts as the middle (0.5).
func itemScore(it Item) float64 {
	f, e := it.Focus, it.Exposure
	if f < 0 {
		f = 0.5
	}
	if e < 0 {
		e = 0.5
	}
	return 0.6*f + 0.2*e + 0.2*float64(it.Stars)/5
}

// distance is 0..1 between two pictures. The document doesn't keep the
// pictures' vectors, so it is structural: 0 inside a burst; inside a setup
// 0.3..0.6 growing with the gap in shooting order; 1 across setups.
func distance(d *Doc, rank []int, a, b int) float64 {
	ia, ib := d.Items[a], d.Items[b]
	if ia.Burst >= 0 && ia.Burst == ib.Burst {
		return 0
	}
	if ia.Setup >= 0 && ia.Setup == ib.Setup && ia.Setup < len(d.Setups) {
		size := max(1, len(d.Setups[ia.Setup].Items))
		return 0.3 + 0.3*math.Min(1, math.Abs(float64(rank[a]-rank[b]))/float64(size))
	}
	return 1
}

// suggest marks StateSuggested on up to Target minus the already picked
// pictures. Old suggestions are cleared first; picked, rejected and not-this
// pictures are never touched.
func suggest(d *Doc) {
	for i := range d.Items {
		if d.Items[i].State == StateSuggested {
			d.Items[i].State = StateNone
		}
	}
	chosen := d.Picked()
	need := d.Target - len(chosen)
	if need <= 0 {
		return
	}
	rank := shootingRank(d.Items)
	remaining := map[int]bool{}
	for i, it := range d.Items {
		if it.State == StateNone {
			remaining[i] = true
		}
	}
	for need > 0 && len(remaining) > 0 {
		// The pool is the best remaining picture of every burst.
		best := map[int]int{} // burst key -> item
		for i := 0; i < len(d.Items); i++ {
			if !remaining[i] {
				continue
			}
			key := d.Items[i].Burst
			if key < 0 {
				key = -1 - i // ungrouped: its own burst
			}
			if j, ok := best[key]; !ok || itemScore(d.Items[i]) > itemScore(d.Items[j]) {
				best[key] = i
			}
		}
		pool := map[int]bool{}
		for _, i := range best {
			pool[i] = true
		}
		for need > 0 && len(pool) > 0 {
			pick, pickV := -1, math.Inf(-1)
			for i := 0; i < len(d.Items); i++ {
				if !pool[i] {
					continue
				}
				dist := 1.0
				for _, c := range chosen {
					dist = math.Min(dist, distance(d, rank, i, c))
				}
				v := mmrLambda*itemScore(d.Items[i]) + (1-mmrLambda)*dist
				if v > pickV+1e-12 {
					pick, pickV = i, v
				}
			}
			d.Items[pick].State = StateSuggested
			chosen = append(chosen, pick)
			delete(pool, pick)
			delete(remaining, pick)
			need--
		}
	}
}
