package horizon

import (
	"testing"

	"toolbox/core/arrange"
)

// Parts made together follow the stroke: all of them at the top, fewer and
// quieter low down, never none.
func TestABandFollowsTheStroke(t *testing.T) {
	d := band()
	for i := range d.Parts {
		for j := range d.Parts {
			if i != j {
				d.Parts[i].Friends = append(d.Parts[i].Friends, d.Parts[j].ID)
			}
		}
	}
	d.Horizon = []arrange.Point{{Bar: 0, Height: 0.15, Density: 0.5}, {Bar: 32, Height: 0.15, Density: 0.5}, {Bar: 48, Height: 0.9, Density: 0.5}, {Bar: 80, Height: 0.9, Density: 0.5}, {Bar: 96, Height: 0.15, Density: 0.5}}
	res := Grow(d, nil, d.ActiveID, 1)
	for bar := 0.0; bar < 96; bar += 8 {
		if len(playing(res.Path.Blocks, bar, bar+8)) == 0 {
			t.Errorf("nothing plays at %v", bar)
		}
	}
	if low, high := len(playing(res.Path.Blocks, 8, 16)), len(playing(res.Path.Blocks, 64, 72)); low != 1 || high != len(d.Parts) {
		t.Errorf("%d parts low, %d high", low, high)
	}
}

// Whole stems are never sent to be grown: it takes gigabytes.
func TestLongStemsPlayAsMade(t *testing.T) {
	d := band()
	for i := range d.Parts {
		d.Parts[i].Bars = 90
		for j := range d.Parts {
			if i != j {
				d.Parts[i].Friends = append(d.Parts[i].Friends, d.Parts[j].ID)
			}
		}
	}
	d.Horizon = stroke(88, 0.2, 0.9, 0.3)
	for _, b := range Grow(d, nil, d.ActiveID, 1).Path.Blocks {
		if len(b.Bloom) > 0 || b.Stage != "" {
			t.Fatalf("%s is bloomed: %v %q", b.ID, b.Bloom, b.Stage)
		}
	}
}
