package handshake

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"unicode"

	"toolbox/core/arrange/tracks"
)

// stop are words both songs will have anyway.
var stop = func() map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(`a an and are as at be but by can can't cause do don't for from get go got had has have he her
		him his how i i'm i've i'll if in into is it it's its just know like me my no not now of oh on one or our out
		she so that that's the their them then there these they this to too up us was we we're what when where who why
		will with yeah yes you you're your ooh ah uh la na hey gonna wanna could would should was were been am all
		way down back over here some any more got let's make see say said`) {
		m[w] = true
	}
	return m
}()

// Word cleans a transcribed word to what is compared.
func Word(s string) string {
	s = strings.ReplaceAll(strings.ToLower(s), "’", "'")
	return strings.Trim(strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '\'' {
			return r
		}
		return -1
	}, s), "'")
}

type said struct {
	bar  float64 // in the song's bars
	beat float64 // 0..4 within the bar
}

func (s *song) vocabulary() map[string][]said {
	out := map[string][]said{}
	if s.WordsGrid.BPM <= 0 {
		return out
	}
	for _, w := range s.Words {
		t := Word(w.Text)
		if len([]rune(t)) < 3 || stop[t] {
			continue
		}
		bar := tracks.MsBar(s.WordsGrid, w.StartMs)
		if bar < 0 {
			continue
		}
		out[t] = append(out[t], said{bar, (bar - math.Floor(bar)) * 4})
	}
	return out
}

func beatGap(a, b float64) float64 {
	d := math.Abs(a - b)
	return math.Min(d, 4-d)
}

// words: both singers land on the same word. A rare word on the same beat is
// the best thing there is.
func words(a, b *song) []Found {
	va, vb := a.vocabulary(), b.vocabulary()
	shared := []string{}
	for w := range va {
		if len(vb[w]) > 0 {
			shared = append(shared, w)
		}
	}
	slices.Sort(shared)
	var out []Found
	for _, w := range shared {
		x, y := va[w], vb[w]
		bx, by, gap := x[0], y[0], 9.0
		for _, i := range x {
			for _, j := range y {
				if g := beatGap(i.beat, j.beat); g < gap-1e-9 {
					bx, by, gap = i, j, g
				}
			}
		}
		rare := 1 / math.Sqrt(math.Sqrt(float64(len(x)*len(y))))
		length := math.Min(1, float64(len([]rune(w))-3)/5)
		score := 0.5 + 0.14*rare + 0.08*length
		why := fmt.Sprintf("Both sing “%s”.", w)
		if gap < 0.3 {
			score += 0.25
			why = fmt.Sprintf("Both land on “%s” on beat %d.", w, int(math.Round(bx.beat))%4+1)
		}
		out = append(out, Found{Kind: SameWord, A: a.ID, B: b.ID, ABar: math.Floor(bx.bar), BBar: math.Floor(by.bar), Bars: 2, Rarity: score, Why: why})
	}
	return out
}
