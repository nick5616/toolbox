package warp

import (
	"context"
	"math"
	"os/exec"
	"path/filepath"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/tracks"
)

// Straight eighths come out swung: the beats stay, the offs are a triplet late.
func TestSwingMovesTheOffsOnly(t *testing.T) {
	rb, err1 := exec.LookPath("rubberband")
	ff, err2 := exec.LookPath("ffmpeg")
	if err1 != nil || err2 != nil {
		t.Skip("needs rubberband and ffmpeg")
	}
	dir := t.TempDir()
	src := filepath.Join(dir, "in.wav")
	clicks(t, src, 240, 0, 20) // eighths at 120
	key, err := tracks.FileKey(src)
	if err != nil {
		t.Fatal(err)
	}
	spec := Spec{Path: src, Grid: arrange.Grid{BPM: 120, Steady: true}, Tempo: 120, Swing: 1, SwingGrid: 8}
	if plain := (Spec{Path: src, Grid: spec.Grid, Tempo: 120}); Needed(plain) || !Needed(spec) || Name(plain) == Name(spec) {
		t.Fatal("swing has to make its own copy")
	}
	res, err := Run(context.Background(), Tools{FFmpeg: ff, RubberBand: rb}, dir, key, spec, nil)
	if err != nil {
		t.Fatal(err)
	}
	r, err := wav.Open(asWAV(t, res.Path))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	l := make([]float64, r.Frames)
	if _, err := r.Read(l, make([]float64, r.Frames)); err != nil {
		t.Fatal(err)
	}
	eighth := 0.25 * sampleRate
	for k := 1; k < 72; k++ {
		want := float64(k) * eighth
		if k%2 == 1 {
			want += eighth / 3
		}
		off, ok := onset(l, int(want))
		if !ok || math.Abs(off) > 0.002*sampleRate {
			t.Errorf("eighth %d is %.1f ms out (heard %v)", k, off/sampleRate*1000, ok)
		}
	}
}
