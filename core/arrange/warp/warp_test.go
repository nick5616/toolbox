package warp

import (
	"context"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/tracks"
)

func TestFactorAndFold(t *testing.T) {
	for _, c := range []struct{ song, tempo, want float64 }{{85, 170, 2}, {170, 85, 0.5}, {100, 128, 1}, {64, 128, 2}, {140, 72, 0.5}} {
		if got := Factor(c.song, c.tempo); got != c.want {
			t.Errorf("Factor(%v, %v) = %v, want %v", c.song, c.tempo, got, c.want)
		}
	}
	if Needed(Spec{Grid: arrange.Grid{BPM: 85, Steady: true}, Tempo: 170}) {
		t.Error("85 under 170 must not stretch")
	}
	if !Needed(Spec{Grid: arrange.Grid{BPM: 85, Steady: true}, Tempo: 170, Shift: 1}) || !Needed(Spec{Grid: arrange.Grid{BPM: 100, Steady: true}, Tempo: 101}) {
		t.Error("shifts and other tempos do stretch")
	}
	g := arrange.Grid{BPM: 80, FirstMs: 500, BarsMs: []float64{500, 3500, 6600}}
	double, f := Fold(g, 160)
	if f != 2 || len(double.BarsMs) != 5 || double.BarsMs[1] != 2000 || double.BarsMs[3] != 5050 {
		t.Errorf("double %v %v", f, double.BarsMs)
	}
	half, f := Fold(arrange.Grid{BPM: 160, FirstMs: 500, BarsMs: []float64{500, 2000, 3500, 5000, 6500}}, 80)
	if f != 0.5 || len(half.BarsMs) != 3 || half.BarsMs[1] != 3500 {
		t.Errorf("half %v %v", f, half.BarsMs)
	}
	tr := &arrange.Track{Chords: []string{"C", "D"}, Energy: []float32{0.2, 0.6}}
	if got := Refold(tr, double, 2); len(got.Chords) != 4 || got.Chords[1] != "C" || len(got.Energy) != 4 {
		t.Errorf("refold up %v %v", got.Chords, got.Energy)
	}
	if got := Refold(tr, half, 0.5); len(got.Chords) != 1 || math.Abs(float64(got.Energy[0])-0.4) > 1e-6 {
		t.Errorf("refold down %v %v", got.Chords, got.Energy)
	}
}

func TestTimeMap(t *testing.T) {
	g := arrange.Grid{BPM: 128, FirstMs: 250, Steady: true}
	p, err := TimeMap(g, 100, 240*sampleRate)
	if err != nil {
		t.Fatal(err)
	}
	if p.Lead != int64(math.Round(math.Round(0.25*sampleRate)*1.28)) || p.Pad != 0 {
		t.Errorf("lead %d pad %d", p.Lead, p.Pad)
	}
	barOut := 240.0 / 100 * sampleRate
	for i, a := range p.Anchors {
		if want := p.Lead + int64(math.Round(float64(i)*barOut)); a.Out != want {
			t.Fatalf("anchor %d at %d, want %d", i, a.Out, want)
		}
	}
	if len(p.Anchors) < 120 {
		t.Errorf("only %d anchors in 4 minutes", len(p.Anchors))
	}
	if p, _ := TimeMap(arrange.Grid{BPM: 100, FirstMs: -100, Steady: true}, 100, sampleRate*10); p.Pad != 4410 || p.Lead != 0 {
		t.Errorf("early downbeat: pad %d lead %d", p.Pad, p.Lead)
	}
}

// clicks writes a click on every beat.
func clicks(t *testing.T, path string, bpm, firstSec, seconds float64) {
	t.Helper()
	n := int(seconds * sampleRate)
	x := make([]float64, n)
	for b := 0; ; b++ {
		at := int(math.Round((firstSec + float64(b)*60/bpm) * sampleRate))
		if at >= n {
			break
		}
		for i := 0; i < 600 && at+i < n; i++ {
			x[at+i] = 0.7 * math.Exp(-float64(i)/90) * math.Sin(2*math.Pi*1800*float64(i)/sampleRate+1.2)
		}
	}
	w, err := wav.Create(path, sampleRate, wav.Float32)
	if err != nil {
		t.Fatal(err)
	}
	if err := w.Write(x, x); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
}

// onset is where the click near frame `at` starts.
func onset(x []float64, at int) (float64, bool) {
	a, b := max(0, at-sampleRate/25), min(len(x), at+sampleRate/25)
	top := 0.0
	for i := a; i < b; i++ {
		top = math.Max(top, math.Abs(x[i]))
	}
	if top < 0.05 {
		return 0, false
	}
	for i := a; i < b; i++ {
		if math.Abs(x[i]) > 0.3*top {
			return float64(i - at), true
		}
	}
	return 0, false
}

// The acceptance check (SPEC "Overprint"): click tracks at 100 and 128 BPM,
// warped together, line up within 5 ms over 4 minutes. Set WARP_SECONDS to
// shorten it while working.
func TestClicksLineUp(t *testing.T) {
	rb, err1 := exec.LookPath("rubberband")
	ff, err2 := exec.LookPath("ffmpeg")
	if err1 != nil || err2 != nil {
		t.Skip("needs rubberband and ffmpeg")
	}
	seconds := 240.0
	if testing.Short() {
		seconds = 40
	}
	const tempo = 114.0 // neither song's: both are stretched
	dir := t.TempDir()
	var onsets [2]map[int]float64
	for i, in := range []struct{ bpm, first float64 }{{100, 0.37}, {128, 0.25}} {
		src := filepath.Join(dir, "in.wav")
		clicks(t, src, in.bpm, in.first, seconds*tempo/in.bpm)
		key, err := tracks.FileKey(src)
		if err != nil {
			t.Fatal(err)
		}
		spec := Spec{Path: src, Grid: arrange.Grid{BPM: in.bpm, FirstMs: in.first * 1000, Steady: true}, Tempo: tempo}
		res, err := Run(context.Background(), Tools{FFmpeg: ff, RubberBand: rb}, dir, key, spec, nil)
		if err != nil {
			t.Fatal(err)
		}
		again, ok := Lookup(dir, key, spec)
		if !ok || again.Path != res.Path || again.Sec != res.Sec {
			t.Fatalf("not cached: %v %+v %+v", ok, again, res)
		}
		x, _, _, err := wav.ReadAll(asWAV(t, res.Path))
		if err != nil {
			t.Fatal(err)
		}
		lead := res.Grid.FirstMs * sampleRate / 1000
		onsets[i] = map[int]float64{}
		for b := 0; ; b++ {
			at := int(math.Round(lead + float64(b)*60/tempo*sampleRate))
			if at >= len(x)-sampleRate/10 {
				break
			}
			if o, ok := onset(x, at); ok {
				onsets[i][b] = o * 1000 / sampleRate
			}
		}
		os.Remove(src)
	}
	worst, n := 0.0, 0
	for b, a := range onsets[0] {
		if c, ok := onsets[1][b]; ok {
			worst = math.Max(worst, math.Abs(a-c))
			n++
		}
	}
	t.Logf("%d beats compared over %.0f s: worst difference %.2f ms", n, seconds, worst)
	if n < int(seconds*tempo/60)-8 {
		t.Errorf("only %d beats found", n)
	}
	if worst > 5 {
		t.Errorf("the two click tracks are %.2f ms apart", worst)
	}
}
