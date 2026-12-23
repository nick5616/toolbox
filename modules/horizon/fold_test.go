package horizon

import (
	"strings"
	"testing"

	"toolbox/core/arrange"
)

func TestFoldTempo(t *testing.T) {
	d := NewDocument()
	d.TempoBPM = 120
	grid := func(bpm float64) arrange.Grid { return arrange.Grid{BPM: bpm, Steady: true} }
	d.Parts = []Part{
		{ID: "half", Bars: 2, Grid: grid(68)},
		{ID: "double", Bars: 8, Grid: grid(200)},
		{ID: "near", Bars: 4, Grid: grid(136)},
		{ID: "hit", Bars: 0, Grid: grid(60)},
	}
	foldTempo(&d)
	want := []struct{ bars, bpm float64 }{{4, 136}, {4, 100}, {4, 136}, {0, 60}}
	for i, w := range want {
		if p := d.Parts[i]; p.Bars != w.bars || p.Grid.BPM != w.bpm {
			t.Errorf("%s: %v bars at %v, want %v at %v", p.ID, p.Bars, p.Grid.BPM, w.bars, w.bpm)
		}
	}
}

func TestAMovedSoundIsNamedBeforeExport(t *testing.T) {
	d := NewDocument()
	d.Parts = []Part{{ID: "a", Name: "bass", Path: "/nowhere/bass.wav"}, {ID: "b", Name: "quiet", Path: "/nowhere/quiet.wav"}}
	d.Paths[0].Blocks = []arrange.Block{{ID: "1", Source: "a", Bars: 4}, {ID: "2", Source: "b", Bars: 4, Muted: true}}
	err := gone(d)
	if err == nil || !strings.Contains(err.Error(), "bass") || strings.Contains(err.Error(), "quiet") {
		t.Fatal(err)
	}
}
