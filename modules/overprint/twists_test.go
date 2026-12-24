package overprint

import (
	"testing"
)

func TestATwistStaysBetweenItsBarsAndItsDialsMoveIt(t *testing.T) {
	doc, look, p := composed(t)
	try := func(id string, set map[string]float64) Built {
		q := p
		q.Twists = []Twist{{ID: id, Amount: 0.6, Seed: 1, Set: set}}
		return BuildScore(doc, q, look)
	}
	for _, k := range TwistKinds {
		if len(k.Dials) == 0 {
			t.Errorf("%s has nothing to turn", k.ID)
		}
		free := try(k.ID, nil)
		for _, d := range k.Dials {
			if d.Max <= d.Min || d.Step <= 0 {
				t.Errorf("%s %s: bad dial", k.ID, d.ID)
			}
			if v, ok := free.TwistAt[k.ID][d.ID]; !ok || v < d.Min || v > d.Max {
				t.Errorf("%s doesn't say where %s stands: %v", k.ID, d.ID, v)
			}
			for _, v := range []float64{d.Min, d.Max} { // neither end breaks anything
				for _, m := range try(k.ID, map[string]float64{d.ID: v}).Marks {
					if m.Bars <= 0 || m.Bar < -1e-6 || m.Bar+m.Bars > p.Bars+1e-6 {
						t.Errorf("%s with %s at %g: mark %+v", k.ID, d.ID, v, m)
					}
				}
			}
		}
		for _, m := range try(k.ID, map[string]float64{"from": 4, "to": 12}).Marks {
			if m.Bar < 4-1e-6 || m.Bar+m.Bars > 12+1e-6 {
				t.Errorf("%s leaves its bars: %+v", k.ID, m)
			}
		}
	}
	end := func(b Built) (z float64) {
		for _, m := range b.Marks {
			z = max(z, m.Bar+m.Bars)
		}
		return z
	}
	if got := end(try(TwistWall, map[string]float64{"to": 6, "open": 2})); got != 6 {
		t.Errorf("the wall ends at %g", got)
	}
	if got := end(try(TwistWall, nil)); got > wallMost {
		t.Errorf("the wall lasts until %g by itself", got)
	}
}
