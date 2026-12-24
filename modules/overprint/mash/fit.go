package mash

import (
	"math"

	"toolbox/core/arrange/warp"
)

// consonance is how well bars [vbar, vbar+n) of a's singing sit on b's harmony
// from bar bbar, with a moved rel semitones against b: chord tones count for
// it, a semitone beside a strong tone against it. -1..1.
func consonance(a *song, vbar float64, b *song, bbar float64, n float64, rel int) float64 {
	sum, weight := 0.0, 0.0
	from := vbar * 4
	for _, nt := range a.notes {
		if nt.at+nt.beats <= from || nt.at >= from+n*4 {
			continue
		}
		k := int(math.Floor(bbar*4 + nt.at - from + math.Min(0.5, nt.beats/2)))
		if k < 0 || k >= len(b.chroma) {
			continue
		}
		row := &b.chroma[k]
		pc := ((nt.pc+rel)%12 + 12) % 12
		near := math.Max(row[(pc+1)%12], row[(pc+11)%12])
		sum += nt.w * (row[pc] - 0.8*near*(1-row[pc]))
		weight += nt.w
	}
	if weight == 0 {
		return 0
	}
	return sum / weight
}

// best is how well a's sung sections can do over b's backing at rel: each
// takes its best section.
func best(a, b *song, rel int) float64 {
	sum, n := 0.0, 0.0
	for _, x := range a.Sects {
		if x.Voice < 0.4 {
			continue
		}
		top := -1.0
		for _, y := range b.Sects {
			if y.Len >= x.Len && y.full[partMusic]+y.full[partWhole]+y.full[partBass] > 0.5 {
				top = math.Max(top, consonance(a, float64(x.Bar), b, float64(y.Bar), float64(x.Len), rel))
			}
		}
		if top > -1 {
			sum, n = sum+top, n+1
		}
	}
	if n == 0 {
		return 0
	}
	return sum / n
}

// keys chooses each song's shift (voices within three semitones) for the best
// harmony between every voice and every other song's band.
func keys(songs []*song, held map[string]float64, want func([]int) float64) []int {
	n := len(songs)
	var table = map[[3]int]float64{}
	at := func(i, j, rel int) float64 {
		k := [3]int{i, j, ((rel % 12) + 12) % 12}
		v, ok := table[k]
		if !ok {
			v = best(songs[i], songs[j], k[2])
			table[k] = v
		}
		return v
	}
	cost := func(s []int) float64 {
		v := 0.0
		for i := range songs {
			for j := range songs {
				if i != j && songs[i].sings() {
					v += at(i, j, s[i]-s[j]) / float64(n-1)
				}
			}
			d := math.Abs(float64(s[i]))
			v -= 0.012 * d
			if d > 2 {
				v -= 0.02
			}
		}
		if want != nil {
			v += want(s)
		}
		return v
	}
	cur := make([]int, n)
	for i, s := range songs {
		if h, ok := held[s.ID]; ok {
			cur[i] = int(math.Round(h))
		}
	}
	if n < 2 {
		return cur
	}
	free := func(i int) bool { _, ok := held[songs[i].ID]; return !ok }
	out := append([]int(nil), cur...)
	low := cost(cur)
	if n <= 4 {
		var walk func(int)
		walk = func(i int) {
			if i == n {
				if c := cost(cur); c > low+1e-9 {
					low = c
					copy(out, cur)
				}
				return
			}
			if !free(i) {
				walk(i + 1)
				return
			}
			for s := -3; s <= 3; s++ {
				cur[i] = s
				walk(i + 1)
			}
			cur[i] = 0
		}
		walk(0)
		return out
	}
	for range 3 {
		for i := range songs {
			if !free(i) {
				continue
			}
			keep := out[i]
			for s := -3; s <= 3; s++ {
				copy(cur, out)
				cur[i] = s
				if c := cost(cur); c > low+1e-9 {
					low, keep = c, s
				}
			}
			out[i] = keep
		}
	}
	return out
}

// tempo keeps the largest stretch of any voice smallest, sharing it between
// the songs; lean (-1..1) tips it towards one of them.
func tempo(songs []Song, lean float64) float64 {
	var bpm []float64
	var voice []bool
	for _, s := range songs {
		for _, st := range s.Stems {
			if st.Grid.BPM > 0 {
				bpm = append(bpm, st.Grid.BPM)
				v := false
				for _, x := range s.Stems {
					v = v || partOf(x.Role) == partVoice
				}
				voice = append(voice, v)
				break
			}
		}
	}
	if len(bpm) == 0 {
		return 120
	}
	if len(bpm) == 1 {
		return bpm[0]
	}
	best, low := 120.0, math.Inf(1)
	for i := 1520; i <= 3800; i++ { // 76..190 in quarter beats
		t := float64(i) / 20
		worst, sum := 0.0, 0.0
		for k, b := range bpm {
			off := t/(b*warp.Factor(b, t)) - 1
			if !voice[k] {
				off *= 0.6 // a band takes more stretching than a voice
			}
			worst = math.Max(worst, math.Abs(off))
			sum += math.Abs(off)
		}
		c := worst + 0.05*sum + 0.012*math.Abs(math.Log2(t/125))
		if worst > 0.13 {
			c += 4 * (worst - 0.13)
		}
		if c < low {
			best, low = t, c
		}
	}
	// lean towards one song while everybody stays comfortable
	for _, k := range bpm {
		own := k * warp.Factor(k, best)
		t := best + (own-best)*math.Max(0, lean)*0.5
		if lean > 0 && math.Abs(t-best) > 0.3 {
			ok := true
			for _, b := range bpm {
				ok = ok && math.Abs(t/(b*warp.Factor(b, t))-1) <= 0.12
			}
			if ok {
				return math.Round(t*10) / 10
			}
			break
		}
	}
	return math.Round(best*10) / 10
}

// Tempo is the one tempo that stretches these songs' voices least.
func Tempo(songs []Song) float64 { return tempo(songs, 0) }
