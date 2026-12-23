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

// A window of a long song, stretched on its own, sits on the same grid as the
// whole: bar 20 is where bar 20 should be.
func TestAWindowLinesUpWithTheWhole(t *testing.T) {
	rb, err1 := exec.LookPath("rubberband")
	ff, err2 := exec.LookPath("ffmpeg")
	if err1 != nil || err2 != nil {
		t.Skip("needs rubberband and ffmpeg")
	}
	const bpm, first, tempo = 100.0, 0.37, 114.0
	dir := t.TempDir()
	src := filepath.Join(dir, "in.wav")
	clicks(t, src, bpm, first, 90)
	key, err := tracks.FileKey(src)
	if err != nil {
		t.Fatal(err)
	}
	spec := Spec{Path: src, Grid: arrange.Grid{BPM: bpm, FirstMs: first * 1000, Steady: true}, Tempo: tempo, From: 16, To: 24}
	res, err := Run(context.Background(), Tools{FFmpeg: ff, RubberBand: rb}, dir, key, spec, nil)
	if err != nil {
		t.Fatal(err)
	}
	whole := spec
	whole.From, whole.To = 0, 0
	if Name(whole) == Name(spec) {
		t.Fatal("a window and the whole share a cache name")
	}
	if res.Sec > 25 {
		t.Errorf("the window is %.0f s long", res.Sec)
	}
	x, _, _, err := wav.ReadAll(asWAV(t, res.Path))
	if err != nil {
		t.Fatal(err)
	}
	worst, n := 0.0, 0
	for b := 16 * 4; b < 24*4; b++ {
		at := int(math.Round(res.Grid.FirstMs*sampleRate/1000 + float64(b)*60/tempo*sampleRate))
		o, ok := onset(x, at)
		if !ok {
			continue
		}
		worst, n = math.Max(worst, math.Abs(o)*1000/sampleRate), n+1
	}
	if n < 30 || worst > 5 {
		t.Errorf("%d beats found, worst %.2f ms off", n, worst)
	}
}
