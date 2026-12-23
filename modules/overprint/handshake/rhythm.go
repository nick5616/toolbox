package handshake

import (
	"fmt"
	"math"
	"slices"
)

// window is how long a stretch feet and keys are compared over, in bars.
const window = 4

// ---------- same feet ----------

// pattern is the drum weight of a bar's sixteen steps, over a window.
func (s *song) pattern(bar int) (p [16]float64, density float64) {
	for k := range window * 16 {
		i := bar*16 + k
		if i < 0 || i >= len(s.hits) {
			return p, 0
		}
		p[k%16] += s.hits[i] / window
	}
	for _, v := range p {
		density += v
	}
	return p, density / 16
}

func cosine(a, b [16]float64) float64 {
	var ab, aa, bb float64
	for i := range a {
		ab, aa, bb = ab+a[i]*b[i], aa+a[i]*a[i], bb+b[i]*b[i]
	}
	if aa == 0 || bb == 0 {
		return 0
	}
	return ab / math.Sqrt(aa*bb)
}

// plain are the beats everyone has.
var plain = func() [][16]float64 {
	var four, eights, back [16]float64
	for i := 0; i < 16; i += 4 {
		four[i] = 1
	}
	for i := 0; i < 16; i += 2 {
		eights[i] = 1
	}
	back[0], back[4], back[8], back[12] = 1, 1, 1, 1
	for i := 2; i < 16; i += 4 {
		back[i] = 0.5
	}
	return [][16]float64{four, eights, back}
}()

func feet(a, b *song) []Found {
	if a.hits == nil || b.hits == nil {
		return nil
	}
	var out []Found
	for i := 0; i+window <= int(a.bars); i += window {
		x, dx := a.pattern(i)
		if dx < 0.08 {
			continue
		}
		for j := 0; j+window <= int(b.bars); j += window {
			y, dy := b.pattern(j)
			if dy < 0.08 {
				continue
			}
			// Likeness around the mean, so two busy bars don't match for being busy.
			c := cosine(centre(x), centre(y))
			if c < 0.75 {
				continue
			}
			common := 0.0
			for _, p := range plain {
				common = math.Max(common, cosine(centre(x), centre(p)))
			}
			rarity := 0.2 + 0.5*(1-math.Max(0, common))*c + 0.15*(c-0.75)*4
			why := "The drums already walk in step."
			if common > 0.85 {
				why = "Both play a plain beat, which half the world does."
			} else if rarity > 0.55 {
				why = "Both drummers skip in the same odd places."
			}
			out = append(out, Found{Kind: SameFeet, A: a.ID, B: b.ID, ABar: float64(i), BBar: float64(j), Bars: window, Rarity: rarity, Why: why})
		}
	}
	return out
}

func centre(p [16]float64) [16]float64 {
	m := 0.0
	for _, v := range p {
		m += v / 16
	}
	for i := range p {
		p[i] -= m
	}
	return p
}

// ---------- lock and key ----------

// beats is a window's loudness per beat.
func (s *song) beats(bar int) (out [window * 4]float64, mean, spread float64) {
	for k := range out {
		for q := range 4 {
			i := bar*16 + k*4 + q
			if i < 0 || i >= len(s.level) {
				return out, 0, 0
			}
			out[k] += s.level[i] / 4
		}
		mean += out[k] / float64(len(out))
	}
	for _, v := range out {
		spread += (v - mean) * (v - mean) / float64(len(out))
	}
	return out, mean, math.Sqrt(spread)
}

func lockAndKey(a, b *song) []Found {
	var out []Found
	for i := 0; i+window <= int(a.bars); i += 2 {
		x, mx, sx := a.beats(i)
		if sx < 0.1 || mx < 0.05 {
			continue
		}
		for j := 0; j+window <= int(b.bars); j += 2 {
			y, my, sy := b.beats(j)
			if sy < 0.1 || my < 0.05 {
				continue
			}
			c := 0.0
			for k := range x {
				c += (x[k] - mx) * (y[k] - my) / float64(len(x))
			}
			c /= sx * sy
			if c > -0.7 {
				continue
			}
			depth := math.Min(1, (sx+sy)/0.6)
			out = append(out, Found{Kind: LockAndKey, A: a.ID, B: b.ID, ABar: float64(i), BBar: float64(j), Bars: window, Rarity: 0.2 + 0.45*(-c)*depth,
				Why: fmt.Sprintf("Where “%s” leaves a hole, “%s” fills it.", a.Name, b.Name)})
		}
	}
	return out
}

// ---------- same breath ----------

type silence struct {
	at, n float64 // beats from the downbeat
}

// breaths are the places the whole song stops for half a beat or more.
func (s *song) breaths() []silence {
	if len(s.level) < 64 {
		return nil
	}
	sorted := slices.Clone(s.level)
	slices.Sort(sorted)
	loud := sorted[len(sorted)*8/10]
	if loud <= 0 {
		return nil
	}
	quiet := loud * 0.08
	var out []silence
	from := -1
	for i := 16; i <= len(s.level)-16; i++ {
		if i < len(s.level)-16 && s.level[i] <= quiet {
			if from < 0 {
				from = i
			}
			continue
		}
		if from >= 0 {
			// at most two bars: longer is a part missing, not a breath
			if n := i - from; n >= 2 && n <= 32 && s.level[from-1] > quiet {
				out = append(out, silence{float64(from) / 4, float64(n) / 4})
			}
			from = -1
		}
	}
	return out
}

func breath(a, b *song) []Found {
	var out []Found
	for _, x := range a.breaths() {
		for _, y := range b.breaths() {
			px, py := math.Mod(x.at, 4), math.Mod(y.at, 4)
			if beatGap(px, py) > 0.26 || math.Abs(x.n-y.n) > 0.25*math.Max(x.n, y.n)+0.01 {
				continue
			}
			rarity := 0.5 + 0.2*math.Min(1, math.Min(x.n, y.n)/2)
			if math.Abs(math.Mod(x.at+x.n, 4)) < 0.26 {
				rarity -= 0.12 // the stop before the one is the usual one
			}
			length := "for half a beat"
			switch {
			case x.n >= 3.5:
				length = "for a whole bar"
			case x.n >= 1.75:
				length = "for two beats"
			case x.n >= 0.75:
				length = "for a beat"
			}
			out = append(out, Found{Kind: SameBreath, A: a.ID, B: b.ID, ABar: math.Max(0, math.Floor(x.at/4)-1), BBar: math.Max(0, math.Floor(y.at/4)-1), Bars: 2, Rarity: rarity,
				Why: fmt.Sprintf("Both stop dead %s, on beat %d.", length, int(px)+1)})
		}
	}
	return out
}
