package overprint

import (
	"math"
	"slices"
	"testing"
	"time"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/plan"
	"toolbox/modules/overprint/breed"
)

// wallOf is a sheet with nine prints up.
func wallOf(t *testing.T, mutation int) (Document, Lookup) {
	t.Helper()
	doc, look := sheet(t)
	doc.Mutation = mutation
	start := time.Now()
	doc, added, err := pullWall(doc, look, PrintOptions{}, plan.Neutral{}, 7)
	if err != nil || len(added) != WallPlaces {
		t.Fatalf("wall: %d, %v", len(added), err)
	}
	t.Logf("nine pulled in %v", time.Since(start))
	return doc, look
}

func viewOf(t *testing.T, doc Document, p Print, look Lookup) plan.Candidate {
	t.Helper()
	v, ok := View(doc, p, look)
	if !ok {
		t.Fatalf("no view of %s", p.Name)
	}
	return v
}

func nearest(t *testing.T, doc Document, ps []Print, look Lookup) (low, mean float64) {
	low = 1
	n := 0
	for i := range ps {
		for j := i + 1; j < len(ps); j++ {
			d := plan.Distance(viewOf(t, doc, ps[i], look), viewOf(t, doc, ps[j], look))
			low = math.Min(low, d)
			mean += d
			n++
		}
	}
	return low, mean / float64(n)
}

func TestTheWallIsNineDifferentPrints(t *testing.T) {
	doc, look := wallOf(t, 35)
	seenLayout, seenAngle := map[string]bool{}, map[string]bool{}
	outside := 0
	for _, p := range doc.Prints {
		seenLayout[layoutOf(p.Seed)] = true
		seenAngle[p.Angle] = true
		if p.Outside {
			outside++
		}
	}
	low, mean := nearest(t, doc, doc.Prints, look)
	t.Logf("layouts %d angles %d, distance nearest %.2f mean %.2f", len(seenLayout), len(seenAngle), low, mean)
	if len(seenLayout) != 9 || len(seenAngle) > 3 || low <= 0 || mean < 0.25 || outside != 3 {
		t.Fatalf("layouts %d angles %d nearest %.2f outside %d", len(seenLayout), len(seenAngle), low, outside)
	}
}

func TestNineMoreKeepsTheKeepers(t *testing.T) {
	doc, look := wallOf(t, 35)
	doc.Prints[1].State, doc.Prints[4].State = StateKept, StateTorn
	next, added, err := pullWall(doc, look, PrintOptions{}, plan.Neutral{}, 8)
	if err != nil {
		t.Fatal(err)
	}
	if len(added) != 8 || next.Prints[1].State != StateKept || next.Prints[4].State != StateTorn || next.Prints[0].State != StateDrawer {
		t.Fatalf("added %d, states %s %s %s", len(added), next.Prints[1].State, next.Prints[4].State, next.Prints[0].State)
	}
}

// parts of a child that came from each parent, and whether they really do.
func inheritance(t *testing.T, doc Document, c, a, b Print) (n map[string]int, moves map[string]int) {
	t.Helper()
	n, moves = map[string]int{}, map[string]int{}
	sources := map[string]map[string]bool{"a": {}, "b": {}}
	for side, p := range map[string]Print{"a": a, "b": b} {
		for _, x := range p.Blocks {
			sources[side][x.Source] = true
		}
	}
	for _, x := range c.Blocks {
		side, wild := breed.Origin(x.ID)
		if side == "" {
			continue
		}
		n[side]++
		if !wild && !sources[side][x.Source] {
			t.Errorf("%s says it is from %s, which never played %s", x.ID, side, x.Source)
		}
		for _, mv := range x.Moves {
			moves[mv.ID[:1]]++
		}
	}
	return n, moves
}

func TestChildrenTakeFromBothAndAreLegal(t *testing.T) {
	doc, look := wallOf(t, 35)
	a, b := doc.Prints[0], doc.Prints[1]
	// give both a move to hand down
	for _, p := range []*Print{&a, &b} {
		p.Blocks = slices.Clone(p.Blocks)
		p.Blocks[0].Moves = []arrange.Move{{ID: "m1", Kind: arrange.MoveStutter, At: 0, Bars: 0.5, Amount: 1, Params: map[string]float64{"div": 16}}}
	}
	doc.Prints[0], doc.Prints[1] = a, b
	start := time.Now()
	kids, err := litterOf(doc, look, a, b, 3, 35)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d children in %v", len(kids), time.Since(start))
	if len(kids) != litter {
		t.Fatalf("%d children", len(kids))
	}
	for _, c := range kids {
		n, moves := inheritance(t, doc, c, a, b)
		if n["a"] < 2 || n["b"] < 2 || moves["a"] == 0 || moves["b"] == 0 {
			t.Errorf("%s: blocks %v moves %v: %s", c.Name, n, moves, c.Reason)
		}
		if !slices.Equal(c.Parents, []string{a.ID, b.ID}) {
			t.Errorf("parents %v", c.Parents)
		}
		built := BuildScore(doc, c, look)
		if br := floor.NewChecker(built.Score, built.Tracks).Check(built.Score.Blocks); len(br) > 0 {
			t.Errorf("%s breaks the floor: %v", c.Name, br[0])
		}
		for g, share := range takenShare(t, doc, c) {
			if share > DefaultKeep+0.01 {
				t.Errorf("%s: %.1f%% of %s appears, Keep is 15%%", c.Name, share*100, g)
			}
		}
	}
	again, err := litterOf(doc, look, a, b, 3, 35)
	if err != nil {
		t.Fatal(err)
	}
	for i := range kids {
		if again[i].ID != kids[i].ID || again[i].Seed != kids[i].Seed || len(again[i].Blocks) != len(kids[i].Blocks) {
			t.Fatalf("child %d isn't the same twice", i)
		}
		for k, x := range kids[i].Blocks {
			y := again[i].Blocks[k]
			if x.ID != y.ID || x.Source != y.Source || x.Bar != y.Bar || x.Offset != y.Offset || x.Bars != y.Bars || len(x.Moves) != len(y.Moves) {
				t.Fatalf("child %d block %d differs", i, k)
			}
		}
	}
}

func TestMutationIsHowWildTheyGet(t *testing.T) {
	doc, look := wallOf(t, 35)
	wild := func(mutation int) float64 {
		sum, n := 0.0, 0
		for pair := range 4 {
			a, b := doc.Prints[pair], doc.Prints[pair+4]
			kids, err := litterOf(doc, look, a, b, 11, mutation)
			if err != nil {
				t.Fatal(err)
			}
			for _, c := range kids {
				v := viewOf(t, doc, c, look)
				sum += math.Min(plan.Distance(v, viewOf(t, doc, a, look)), plan.Distance(v, viewOf(t, doc, b, look)))
				n++
				for _, x := range c.Blocks {
					if _, w := breed.Origin(x.ID); w && mutation == 0 {
						t.Fatalf("%s mutated at 0: %s", c.Name, x.ID)
					}
				}
			}
		}
		return sum / float64(n)
	}
	calm, mid, mad := wild(0), wild(50), wild(100)
	t.Logf("distance from nearer parent: 0 %.3f, 50 %.3f, 100 %.3f", calm, mid, mad)
	if mad <= calm+0.02 {
		t.Fatalf("mutation changes nothing: %.3f then %.3f", calm, mad)
	}
}

func TestSixGenerationsStayDifferent(t *testing.T) {
	doc, look := wallOf(t, 35)
	a, b := doc.Prints[0], doc.Prints[1]
	for gen := range 6 {
		kids, err := litterOf(doc, look, a, b, int64(100+gen), 35)
		if err != nil {
			t.Fatalf("gen %d: %v", gen, err)
		}
		doc.Prints = append(doc.Prints, kids...)
		low, mean := nearest(t, doc, kids, look)
		t.Logf("gen %d: %d children, nearest %.2f mean %.2f, from parents %.2f", gen+1, len(kids), low, mean,
			plan.Distance(viewOf(t, doc, kids[0], look), viewOf(t, doc, a, look)))
		if len(kids) < 4 || low < 0.08 || mean < 0.25 {
			t.Fatalf("gen %d has collapsed: nearest %.2f mean %.2f", gen+1, low, mean)
		}
		// breed the two that differ most, as a person with an eye would
		best := -1.0
		for i := range kids {
			for j := i + 1; j < len(kids); j++ {
				if d := plan.Distance(viewOf(t, doc, kids[i], look), viewOf(t, doc, kids[j], look)); d > best {
					best, a, b = d, kids[i], kids[j]
				}
			}
		}
	}
}

func TestLockedLayersComeThroughUnchanged(t *testing.T) {
	doc, look := wallOf(t, 80)
	a, b := doc.Prints[0], doc.Prints[1]
	lane := a.Blocks[0].Source
	a.Locked = []string{lane}
	doc.Prints[0] = a
	want, _ := Locked(a)
	same := func(p Print, what string, ids bool) {
		t.Helper()
		for _, w := range want {
			i := slices.IndexFunc(p.Blocks, func(x arrange.Block) bool {
				return x.Source == w.Source && x.Bar == w.Bar && x.Bars == w.Bars && x.Offset == w.Offset && x.Loop == w.Loop && x.LoopBars == w.LoopBars && len(x.Moves) == len(w.Moves) && x.GainDB == w.GainDB && x.Shift == w.Shift && (!ids || x.ID == w.ID)
			})
			if i < 0 {
				t.Errorf("%s lost locked block %s (%s bar %v)", what, w.ID, w.Source, w.Bar)
			}
		}
		n := 0
		for _, x := range p.Blocks {
			if x.Source == lane {
				n++
			}
		}
		if n != len(want) {
			t.Errorf("%s: %d blocks on the locked layer, want %d", what, n, len(want))
		}
		if p.BPM != a.BPM || shiftFor(p, groupOf(doc, lane)) != shiftFor(a, groupOf(doc, lane)) {
			t.Errorf("%s: tempo or key moved", what)
		}
	}
	for seed := range int64(5) {
		p, err := reprint(doc, look, a, PrintOptions{Seed: 50 + seed})
		if err != nil {
			t.Fatal(err)
		}
		same(p, "reprint", true)
	}
	kids, err := litterOf(doc, look, a, b, 5, 80)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range kids {
		same(c, "child", false)
	}
}
