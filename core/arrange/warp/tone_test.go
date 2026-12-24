package warp

import (
	"context"
	"math"
	"os/exec"
	"path/filepath"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
)

// A held vowel moved in pitch and in formants, each by itself: the pitch lands
// where Shift says, the vowel's body where Voice and Tone say, and the length
// stays the song's.
func TestToneMovesOnlyTheFormants(t *testing.T) {
	rb, err1 := exec.LookPath("rubberband")
	ff, err2 := exec.LookPath("ffmpeg")
	if err1 != nil || err2 != nil {
		t.Skip("needs rubberband and ffmpeg")
	}
	const f0, body = 130.0, 1300.0
	dir := t.TempDir()
	src := filepath.Join(dir, "in.wav")
	x := make([]float64, 8*sampleRate)
	for k := 1; k < 60; k++ {
		f := f0 * float64(k)
		a := 0.12 / (1 + math.Pow((f-body)/160, 2))
		for i := range x {
			x[i] += a * math.Sin(2*math.Pi*f*float64(i)/sampleRate+float64(k*k))
		}
	}
	if err := wav.Write(src, sampleRate, wav.Float32, x, x); err != nil {
		t.Fatal(err)
	}
	for i, c := range []struct {
		shift, tone float64
		keep        bool
		pitch, body float64 // semitones from the original
	}{{3, 0, true, 3, 0}, {3, 0, false, 3, 3}, {0, 4, true, 0, 4}, {3, -4, true, 3, -4}, {-2, 3, false, -2, 1}} {
		s := Spec{Path: src, Grid: arrange.Grid{BPM: 120, Steady: true}, Tempo: 126, Shift: c.shift, Tone: c.tone, Formant: c.keep}
		r, err := Run(context.Background(), Tools{FFmpeg: ff, RubberBand: rb}, dir, "k", s, nil)
		if err != nil {
			t.Fatal(err)
		}
		y, _, _, err := wav.ReadAll(asWAV(t, r.Path))
		if err != nil {
			t.Fatal(err)
		}
		if want := 8.0 * 120 / 126; math.Abs(float64(len(y))/sampleRate-want) > 0.01 || math.Abs(r.Sec-want) > 0.01 {
			t.Errorf("%d: %.3f s (says %.3f), want %.3f", i, float64(len(y))/sampleRate, r.Sec, want)
		}
		y = y[2*sampleRate : 4*sampleRate]
		at := func(f float64) float64 { // its strength at one frequency
			var re, im float64
			for n, v := range y {
				w := 0.5 - 0.5*math.Cos(2*math.Pi*float64(n)/float64(len(y)))
				re += w * v * math.Cos(2*math.Pi*f*float64(n)/sampleRate)
				im += w * v * math.Sin(2*math.Pi*f*float64(n)/sampleRate)
			}
			return math.Hypot(re, im)
		}
		// the pitch, by where the harmonics line up
		best, top := 0.0, 0.0
		for d := -6.0; d <= 6; d += 0.1 {
			f, sum := f0*math.Pow(2, d/12), 0.0
			for k := 6; k < 14; k++ {
				sum += at(f * float64(k))
			}
			if sum > top {
				best, top = d, sum
			}
		}
		if math.Abs(best-c.pitch) > 0.15 {
			t.Errorf("%d: pitch moved %.1f, want %.1f", i, best, c.pitch)
		}
		// the body: the centre of the strongest harmonics
		f, sum, mid := f0*math.Pow(2, c.pitch/12), 0.0, 0.0
		for k := 3; k < 24; k++ {
			a := at(f * float64(k))
			sum, mid = sum+a*a, mid+a*a*f*float64(k)
		}
		if got := 12 * math.Log2(mid/sum/body); math.Abs(got-c.body) > 1.2 {
			t.Errorf("%d: formants moved %.1f, want %.1f", i, got, c.body)
		}
	}
}
