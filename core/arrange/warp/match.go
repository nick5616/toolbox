// Package warp makes a sound keep a piece's time: Rubber Band (a separate
// program) stretches it to the piece's tempo and shifts its pitch, bar line by
// bar line, and the result is cached beside everything else made from the file.
package warp

import (
	"math"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Factor is the power of two that brings a song's own tempo nearest the
// piece's: 85 under 170 is 2 (counted twice as fast, not stretched at all),
// 170 under 85 is 0.5.
func Factor(songBPM, tempo float64) float64 {
	if songBPM <= 0 || tempo <= 0 {
		return 1
	}
	f := 1.0
	for songBPM*f < tempo/math.Sqrt2-1e-9 {
		f *= 2
	}
	for songBPM*f > tempo*math.Sqrt2+1e-9 {
		f /= 2
	}
	return f
}

// Stretch is how far a song has to be stretched to reach tempo after half and
// double time: 0.08 is 8 %.
func Stretch(songBPM, tempo float64) float64 {
	if songBPM <= 0 || tempo <= 0 {
		return 0
	}
	return math.Abs(tempo/(songBPM*Factor(songBPM, tempo)) - 1)
}

// Fold counts a grid's bars in the units of a piece at tempo: every bar halved
// when the song is at half the tempo, two joined when it is at double. Bar 0
// stays where it was.
func Fold(g arrange.Grid, tempo float64) (arrange.Grid, float64) {
	f := Factor(g.BPM, tempo)
	if f == 1 {
		return g, 1
	}
	out := g
	out.BPM = g.BPM * f
	out.BarsMs = nil
	n := len(g.BarsMs)
	if n > 1 {
		if f > 1 {
			parts := int(f)
			for i := 0; i < n-1; i++ {
				for k := 0; k < parts; k++ {
					out.BarsMs = append(out.BarsMs, g.BarsMs[i]+(g.BarsMs[i+1]-g.BarsMs[i])*float64(k)/float64(parts))
				}
			}
			out.BarsMs = append(out.BarsMs, g.BarsMs[n-1])
		} else {
			step := int(math.Round(1 / f))
			for i := 0; i < n; i += step {
				out.BarsMs = append(out.BarsMs, g.BarsMs[i])
			}
			if len(out.BarsMs) < 2 {
				out.BarsMs = []float64{g.BarsMs[0], g.BarsMs[0] + float64(step)*(g.BarsMs[1]-g.BarsMs[0])}
			}
		}
	}
	return out, f
}

// Refold is a prepared track re-counted the way Fold re-counts its grid, so
// its beats still mean beats. Times (notes, phrases, hits) don't change.
func Refold(t *arrange.Track, grid arrange.Grid, factor float64) *arrange.Track {
	if t == nil {
		return nil
	}
	out := *t
	out.Grid = grid
	if factor == 1 {
		return &out
	}
	out.Chroma = resample(t.Chroma, factor, func(a, b []float32) []float32 {
		m := make([]float32, max(len(a), len(b)))
		for i := range m {
			var x, y float32
			if i < len(a) {
				x = a[i]
			}
			if i < len(b) {
				y = b[i]
			}
			m[i] = (x + y) / 2
		}
		return m
	})
	out.Chords = resample(t.Chords, factor, func(a, b string) string {
		if a != "" {
			return a
		}
		return b
	})
	// Bands and energy are per bar, like beats are per beat.
	out.Bands = resample(t.Bands, factor, func(a, _ []float32) []float32 { return a })
	out.Energy = resample(t.Energy, factor, func(a, b float32) float32 { return (a + b) / 2 })
	out.Turns = make([]arrange.Turn, len(t.Turns))
	for i, x := range t.Turns {
		x.Bar *= factor
		out.Turns[i] = x
	}
	out.Phrases = make([]arrange.Phrase, len(t.Phrases))
	for i, p := range t.Phrases {
		p.Bar = math.Floor(tracks.MsBar(grid, p.StartMs))
		out.Phrases[i] = p
	}
	return &out
}

// resample repeats every value (factor 2, 4) or joins neighbours (1/2, 1/4).
func resample[T any](in []T, factor float64, join func(a, b T) T) []T {
	if factor > 1 {
		n := int(factor)
		out := make([]T, 0, len(in)*n)
		for _, v := range in {
			for range n {
				out = append(out, v)
			}
		}
		return out
	}
	step := int(math.Round(1 / factor))
	out := make([]T, 0, len(in)/step+1)
	for i := 0; i < len(in); i += step {
		v := in[i]
		for k := 1; k < step && i+k < len(in); k++ {
			v = join(v, in[i+k])
		}
		out = append(out, v)
	}
	return out
}
