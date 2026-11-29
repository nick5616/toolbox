package flipbook

import (
	"math"
	"slices"
	"testing"
)

func TestTimingVectors(t *testing.T) {
	var v timingVectors
	readJSON(t, "flipbook-timing.json", &v)
	if len(v.Cases) < 8 {
		t.Fatal("vectors look empty")
	}
	near := func(a, b float64) bool { return math.Abs(a-b) < 1e-9 }
	for _, c := range v.Cases {
		starts := FrameStartsMs(c.Holds, c.FPS)
		if len(starts) != len(c.StartsMs) {
			t.Fatalf("%s: starts", c.Name)
		}
		for i := range starts {
			if !near(starts[i], c.StartsMs[i]) {
				t.Errorf("%s: start %d = %v, want %v", c.Name, i, starts[i], c.StartsMs[i])
			}
		}
		if !near(TotalMs(c.Holds, c.FPS), c.TotalMs) || TotalTicks(c.Holds) != c.TotalTicks {
			t.Errorf("%s: total", c.Name)
		}
		if MP4Rate(c.FPS) != c.MP4Rate || OutputFramesPerTick(c.FPS) != c.OutPerTick {
			t.Errorf("%s: mp4 rate %d", c.Name, MP4Rate(c.FPS))
		}
		if d := GIFDelaysCs(c.Holds, c.FPS); !slices.Equal(d, c.GIFDelaysCs) {
			t.Errorf("%s: gif delays %v, want %v", c.Name, d, c.GIFDelaysCs)
		}
		for _, p := range c.Probes {
			if got := FrameAtMs(c.Holds, c.FPS, p.Ms); got != p.Frame {
				t.Errorf("%s: frame at %d ms = %d, want %d", c.Name, p.Ms, got, p.Frame)
			}
		}
		cues := CueTimesMs(c.Holds, c.FPS, c.CueFrames, c.Loops)
		if len(cues) != len(c.CueMsLooped) {
			t.Fatalf("%s: cue count", c.Name)
		}
		for i := range cues {
			if !near(cues[i], c.CueMsLooped[i]) {
				t.Errorf("%s: cue %d = %v, want %v", c.Name, i, cues[i], c.CueMsLooped[i])
			}
		}
	}
}

func TestMP4Rate(t *testing.T) {
	want := map[int]int{1: 24, 2: 24, 3: 24, 4: 24, 6: 24, 8: 24, 12: 24, 15: 30, 24: 24, 30: 30}
	for _, fps := range SpeedSteps {
		r := MP4Rate(fps)
		if r != want[fps] || r%fps != 0 || r < 24 {
			t.Errorf("MP4Rate(%d) = %d, want %d", fps, r, want[fps])
		}
	}
}

func TestGIFDelays(t *testing.T) {
	// 8 fps: 12.5 cs per tick, cumulative rounding gives 13,12,13,12 (no drift).
	if got := GIFDelaysCs([]int{1, 1, 1, 1}, 8); !slices.Equal(got, []int{13, 12, 13, 12}) {
		t.Errorf("8 fps: %v", got)
	}
	// 30 fps: 3.33 cs per tick: 3,4,3 and none under 2.
	if got := GIFDelaysCs([]int{1, 1, 1}, 30); !slices.Equal(got, []int{3, 4, 3}) {
		t.Errorf("30 fps: %v", got)
	}
	// Drift stays under 10 ms for every speed when nothing is clamped.
	for _, fps := range SpeedSteps {
		holds := make([]int, 40)
		for i := range holds {
			holds[i] = 1 + i%3
		}
		sum := 0
		for _, d := range GIFDelaysCs(holds, fps) {
			sum += d
		}
		if drift := math.Abs(float64(sum)*10 - TotalMs(holds, fps)); drift >= 10 {
			t.Errorf("%d fps drifts %.2f ms", fps, drift)
		}
	}
}

func TestFrameAtMsBoundaries(t *testing.T) {
	h := []int{2, 1, 3}
	for ms, want := range map[int]int{-1: 0, 0: 0, 249: 0, 250: 1, 374: 1, 375: 2, 749: 2, 750: 2, 5000: 2} {
		if got := FrameAtMs(h, 8, ms); got != want {
			t.Errorf("at %d: %d, want %d", ms, got, want)
		}
	}
	if FrameAtMs(nil, 8, 10) != 0 {
		t.Error("empty")
	}
}

func TestDocCueTimes(t *testing.T) {
	d := validDoc(t)
	d.Frames = []FlipFrame{{ID: "aaaaaaaa", Hold: 2}, {ID: "bbbbbbbb", Hold: 1}, {ID: "cccccccc", Hold: 1}}
	d.Cues = []FlipCue{{ID: "11111111", Frame: "cccccccc"}, {ID: "22222222", Frame: "gone0000"}, {ID: "33333333", Frame: "bbbbbbbb"}}
	got := DocCueTimesMs(d, 2)
	want := []float64{375, 250, 500 + 375, 500 + 250}
	if !slices.Equal(got, want) {
		t.Errorf("%v, want %v", got, want)
	}
}
