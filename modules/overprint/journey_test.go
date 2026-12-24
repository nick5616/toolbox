package overprint

import (
	"math"
	"testing"

	"toolbox/core/arrange"
)

// A record commits: one tune and one voice at a time unless it is asked for
// more, as long as she asked, never empty.
func TestARecipeIsKept(t *testing.T) {
	doc, look := sheetOf(t, map[string]float64{"Alpha": 118, "Beta": 122, "Gamma": 126, "Delta": 120})
	role := map[string]arrange.Role{}
	for _, g := range doc.Groups {
		for _, x := range g.Tracks {
			role[x.ID] = x.Role
		}
	}
	most := func(r Recipe) (busy float64, minutes float64) {
		doc.Recipe = &r
		p, err := Pull(doc, look, PrintOptions{Seed: 4})
		if err != nil {
			t.Fatal(err)
		}
		sum, n := 0.0, int(p.Bars)
		for bar := range n {
			at, tunes := map[string]bool{}, 0
			for _, b := range p.Blocks {
				if b.Bar <= float64(bar)+0.5 && b.Bar+b.Bars > float64(bar)+0.5 && role[b.Source] != "" && !at[b.Source] {
					at[b.Source] = true
					if role[b.Source] == arrange.RoleMusic {
						tunes++
					}
				}
			}
			if len(at) == 0 {
				t.Errorf("%+v: nothing plays in bar %d", r, bar)
			}
			if len(at) > r.atOnce()+1 { // a voice may lean over a bar line
				t.Errorf("%+v: %d at once in bar %d, asked for %d", r, len(at), bar, r.atOnce())
			}
			if r.Busy < 0.3 && tunes > 1 {
				t.Errorf("%+v: two tunes in bar %d", r, bar)
			}
			sum += float64(len(at))
		}
		if p.Recipe == nil || *p.Recipe != r {
			t.Errorf("the print forgot its recipe: %+v", p.Recipe)
		}
		return sum / float64(n), p.Bars * 4 / p.BPM
	}
	calm, a := most(Recipe{Minutes: 2, Busy: 0, Variety: 0.5})
	full, b := most(Recipe{Minutes: 8, Busy: 1, Variety: 0.5})
	if math.Abs(a-2) > 0.3 || math.Abs(b-8) > 0.3 {
		t.Errorf("asked for 2 and 8 minutes, got %.1f and %.1f", a, b)
	}
	if full < calm+1.5 {
		t.Errorf("packed (%.1f) is hardly fuller than calm (%.1f)", full, calm)
	}
}
