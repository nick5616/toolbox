package arrangework

import (
	"testing"

	"toolbox/core/arrange"
)

func TestWarpSpecs(t *testing.T) {
	grid := arrange.Grid{BPM: 100, Steady: true}
	score := arrange.Score{TempoBPM: 100, Sources: []arrange.Source{
		{ID: "v", Path: "/v.wav", Role: arrange.RoleLeadVocal, Grid: grid, Bars: 8, Key: "C major", Shift: 2},
		{ID: "d", Path: "/d.wav", Role: arrange.RoleDrums, Grid: grid, Bars: 8, Key: "C major", Shift: 2},
		{ID: "f", Path: "/f.wav", Role: arrange.RoleMusic, Grid: arrange.Grid{BPM: 50, Steady: true}, Bars: 8},
		{ID: "o", Path: "/o.wav", Role: arrange.RoleOneShot},
	}, Blocks: []arrange.Block{{Source: "v"}, {Source: "v", Bar: 4}, {Source: "d", Shift: 1}, {Source: "f"}, {Source: "o"}, {Source: "v", Shift: 1}}}
	got := WarpSpecs(score)
	// drums play at what their track is set to, never at a block's change of notes
	if len(got) != 3 || got[0].Shift != 2 || !got[0].Formant || got[1].Shift != 2 || got[1].Formant || got[2].Shift != 3 {
		t.Fatalf("%+v", got)
	}
}
