package export

import (
	"math"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

func TestTheSheetKeepsTimeThroughATempoChange(t *testing.T) {
	plan := arrange.SoundPlan{TempoBPM: 120, Tempos: []arrange.SoundTempo{{Sec: 0, BPM: 120}, {Sec: 16, BPM: 60}}}
	for bar, sec := range map[float64]float64{0: 0, 4: 8, 8: 16, 10: 24} {
		if got := plan.SecAt(bar); math.Abs(got-sec) > 1e-9 {
			t.Errorf("bar %g at %g, want %g", bar, got, sec)
		}
		if got := plan.BarAt(sec); math.Abs(got-bar) > 1e-9 {
			t.Errorf("%g s is bar %g, want %g", sec, got, bar)
		}
	}
	s := arrange.Score{TempoBPM: 120, Bars: 16, Sections: []arrange.Section{{ID: "a", Name: "Intro", Bars: 8}, {ID: "b", Name: "Slow", Bar: 8, Bars: 8}}}
	got := sheet(s, Options{Name: "x", Songs: []SheetSong{{Name: "One"}, {Name: "Two", Bar: 8, With: "A, B"}}, Hosts: map[string]string{"b": "B"}}, Result{}, render.Result{Plan: plan}, nil).text()
	for _, want := range []string{"60 to 120 BPM", "0:16   Two (A, B)", "0:16   bar 9", "60 BPM, B leads", "tempo changes along the way"} {
		if !strings.Contains(got, want) {
			t.Errorf("no %q in\n%s", want, got)
		}
	}
}
