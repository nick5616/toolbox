package crossings

import (
	"regexp"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
)

func track(key int, hits, bars int, bright, noise float32) *arrange.Track {
	t := &arrange.Track{Energy: make([]float32, bars), HitsMs: make([]float64, hits), Body: arrange.Body{Brightness: []float32{bright}, Noise: []float32{noise}}}
	for range bars * 4 {
		row := make([]float32, 12)
		row[key], row[(key+7)%12] = 1, 0.8
		t.Chroma = append(t.Chroma, row)
	}
	return t
}

func input(parts []Part, blocks []arrange.Block, bars float64) Input {
	s := arrange.Score{TempoBPM: 120, Bars: bars}
	tr := map[string]*arrange.Track{}
	for _, p := range parts {
		tr[p.ID] = p.Track
		s.Sources = append(s.Sources, arrange.Source{ID: p.ID, Name: p.Name, Role: p.Role, Bars: p.Bars, Key: p.Key, Grid: arrange.Grid{BPM: 120, Confirmed: true, Confidence: 1}})
	}
	return Input{Parts: parts, Blocks: blocks, Bars: bars, Check: floor.NewChecker(s, tr), Seed: 1}
}

func b(id, src string, bar, bars float64) arrange.Block {
	return arrange.Block{ID: id, Source: src, Bar: bar, Bars: bars, Loop: true}
}

func TestSmoothSongNeedsNoCrossing(t *testing.T) {
	in := input([]Part{
		{ID: "c", Name: "Chords", Role: arrange.RoleMusic, Bars: 4, Key: "D minor", Track: track(2, 8, 4, .5, .2)},
		{ID: "l", Name: "Lead", Role: arrange.RoleLead, Bars: 4, Key: "F major", Track: track(2, 8, 4, .55, .2)},
	}, []arrange.Block{b("1", "c", 0, 32), b("2", "l", 16, 16)}, 32)
	if got := Joins(in, -1); len(got) != 0 {
		t.Fatalf("%+v", got)
	}
}

func TestAKeyChangeGetsABridge(t *testing.T) {
	in := input([]Part{
		{ID: "c", Name: "Chords", Role: arrange.RoleMusic, Bars: 4, Key: "D minor", Track: track(2, 8, 4, .5, .2)},
		{ID: "o", Name: "Other chords", Role: arrange.RoleMusic, Bars: 4, Key: "B major", Track: track(2, 8, 4, .5, .2)},
		{ID: "p", Name: "Hiss", Role: arrange.RoleTexture, Bars: 4, Track: track(2, 0, 4, .9, .8)},
	}, []arrange.Block{b("1", "c", 0, 16), b("2", "o", 16, 16)}, 32)
	got := Joins(in, -1)
	if len(got) != 1 || got[0].Bar != 16 {
		t.Fatalf("%+v", got)
	}
	kinds := map[string]bool{}
	for _, w := range got[0].Ways {
		kinds[w.Kind] = true
		if len(w.Blocks) < len(in.Blocks) || w.Line == "" {
			t.Errorf("%s: %+v", w.Kind, w)
		}
		for _, bl := range w.Blocks {
			if in.part(bl.Source) == nil {
				t.Errorf("%s uses a sound that isn't ours", w.Kind)
			}
		}
	}
	if !kinds[Bridge] || !kinds[River] {
		t.Errorf("ways: %v", kinds)
	}
	if len(in.Blocks) != 2 || in.Blocks[0].Moves != nil {
		t.Error("input changed")
	}
}

func TestAskedAnywhereOffersCliffAndFog(t *testing.T) {
	in := input([]Part{
		{ID: "c", Name: "Chords", Role: arrange.RoleMusic, Bars: 4, Track: track(2, 8, 4, .5, .2)},
		{ID: "d", Name: "Kit", Role: arrange.RoleDrums, Bars: 4, Track: track(0, 32, 4, .7, .7)},
	}, []arrange.Block{b("1", "c", 0, 32), b("2", "d", 0, 32)}, 32)
	got := Joins(in, 16)
	if len(got) != 1 {
		t.Fatalf("%+v", got)
	}
	kinds := map[string]bool{}
	for _, w := range got[0].Ways {
		kinds[w.Kind] = true
	}
	if !kinds[Cliff] || !kinds[Fog] || !kinds[Gait] {
		t.Errorf("ways: %v", kinds)
	}
}

func TestNothingFitsLeavesAPlot(t *testing.T) {
	// two kits and nothing else: no note to hold, nothing to run underneath
	in := input([]Part{
		{ID: "d", Name: "Kit", Role: arrange.RoleDrums, Bars: 4, Track: track(0, 8, 4, .2, .2)},
		{ID: "e", Name: "Other kit", Role: arrange.RoleDrums, Bars: 4, Track: track(0, 8, 4, .9, .9)},
	}, []arrange.Block{b("1", "d", 0, 16), b("2", "e", 16, 16)}, 32)
	got := Joins(in, -1)
	if len(got) != 1 || got[0].Empty == nil || len(got[0].Ways) != 0 {
		t.Fatalf("%+v", got)
	}
	if !regexp.MustCompile(`^4 bars, .*(sparse|steady|thick), .*(rising|falling|level)\.$`).MatchString(got[0].Empty.Note) {
		t.Errorf("note %q", got[0].Empty.Note)
	}
}
