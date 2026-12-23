package horizon

import (
	"testing"

	"toolbox/core/arrange/als"
)

func TestLandASet(t *testing.T) {
	set := &als.Set{Tempo: 120, SigNum: 4, Tracks: []als.Track{
		{Name: "Drums", Kind: als.KindAudio, Color: 9, Clips: []als.Clip{{Start: 16, End: 32}, {Start: 32, End: 64}}},
		{Name: "Bass", Kind: als.KindMIDI, Color: -1, Clips: []als.Clip{{Start: 32, End: 64}}},
	}, Marks: []als.Locator{{Beat: 0, Name: "In"}, {Beat: 32, Name: "Go"}}}
	d := NewDocument()
	d.Parts = []Part{{ID: "a", Name: "x Drums", Path: "/x/x Drums.wav"}}
	got := land(d, set, "x", map[int]string{0: "a"}, map[string]float64{"a": 32})
	blocks := BlocksOf(&got, got.ActiveID)
	if len(blocks) != 1 || blocks[0].Bar != 4 || blocks[0].Bars != 12 || blocks[0].Offset != 4 || blocks[0].Loop {
		t.Fatalf("blocks: %+v", blocks)
	}
	if got.Parts[0].Bars != 16 || got.Parts[0].Grid.FirstMs != 0 || got.Parts[0].Color != 1 {
		t.Errorf("part: %+v", got.Parts[0])
	}
	if len(got.Plots) != 1 || got.Plots[0].Bar != 8 || got.Plots[0].Bars != 8 {
		t.Errorf("plots: %+v", got.Plots)
	}
	sec := PathByID(&got, got.ActiveID).Sections
	if len(sec) != 2 || sec[1].Bar != 8 || sec[1].Name != "Go" || len(got.Horizon) == 0 {
		t.Errorf("sections: %+v", sec)
	}
}
