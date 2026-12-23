package overprint

import (
	"math"
	"os"
	"slices"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/plan"
	"toolbox/core/arrange/warp"
	"toolbox/modules/overprint/angles"
)

// taken is the share of each song's running time a print reads.
func takenShare(t *testing.T, doc Document, p Print) map[string]float64 {
	t.Helper()
	out := map[string]float64{}
	for _, g := range doc.Groups {
		length := g.Bars * warp.Factor(g.Grid.BPM, p.BPM)
		var spans [][2]float64
		for _, b := range p.Blocks {
			if !g.has(b.Source) || b.Muted {
				continue
			}
			speed := b.Speed
			if speed <= 0 {
				speed = 1
			}
			n := b.Bars * speed
			if b.Loop {
				loop := b.LoopBars
				if loop <= 0 {
					loop = length - b.Offset
				}
				n = math.Min(n, loop)
			}
			spans = append(spans, [2]float64{b.Offset, math.Min(length, b.Offset+n)})
		}
		slices.SortFunc(spans, func(a, b [2]float64) int {
			if a[0] < b[0] {
				return -1
			}
			return 1
		})
		sum, end := 0.0, 0.0
		for _, s := range spans {
			if a := math.Max(s[0], end); s[1] > a {
				sum += s[1] - a
				end = s[1]
			}
		}
		out[g.ID] = sum / length
	}
	return out
}

func TestEveryAngleKeepsItsPromises(t *testing.T) {
	doc, look := sheet(t)
	for _, a := range angles.All {
		for seed := range int64(3) {
			doc.Angle = a.ID
			p, err := FirstPrint(doc, look, seed+1)
			if err != nil {
				t.Errorf("%s/%d: %v", a.ID, seed, err)
				continue
			}
			for g, share := range takenShare(t, doc, p) {
				if share > DefaultKeep+0.002 {
					t.Errorf("%s/%d: %.1f%% of %s appears, Keep is 15%%", a.ID, seed, share*100, g)
				}
			}
			built := BuildScore(doc, p, look)
			if br := floor.NewChecker(built.Score, built.Tracks).Check(built.Score.Blocks); len(br) > 0 {
				t.Errorf("%s/%d breaks the floor: %v", a.ID, seed, br[0])
			}
			if p.Angle != a.ID || p.Reason == "" || p.Name == "" || len(p.Sections) == 0 || p.Bars < 12 || p.Bars*240/p.BPM < shortest {
				t.Errorf("%s/%d: %q, %v bars, %d sections: %s", a.ID, seed, p.Name, p.Bars, len(p.Sections), p.Reason)
			}
			again, _ := FirstPrint(doc, look, seed+1)
			if len(again.Blocks) != len(p.Blocks) || again.Reason != p.Reason {
				t.Errorf("%s/%d isn't the same print twice", a.ID, seed)
			}
			for i := range min(len(p.Blocks), len(again.Blocks)) {
				x, y := p.Blocks[i], again.Blocks[i]
				if x.Source != y.Source || x.Bar != y.Bar || x.Offset != y.Offset || x.Bars != y.Bars {
					t.Errorf("%s/%d: block %d moved", a.ID, seed, i)
					break
				}
			}
		}
	}
}

func TestKeepTurnsUpAndKeepsakesAreHeard(t *testing.T) {
	doc, look := sheet(t)
	g := doc.Groups[0]
	var drum string
	for _, tr := range g.Tracks {
		if tr.Role == arrange.RoleDrums {
			drum = tr.ID
		}
	}
	doc.Keepsakes = []Fragment{{ID: "k", Group: g.ID, Track: drum, Bar: 40, Bars: 2}}
	for _, a := range angles.All {
		doc.Angle = a.ID
		p, err := FirstPrint(doc, look, 5)
		if err != nil {
			t.Fatalf("%s: %v", a.ID, err)
		}
		f := warp.Factor(g.Grid.BPM, p.BPM)
		if !slices.ContainsFunc(p.Blocks, func(b arrange.Block) bool {
			return g.has(b.Source) && b.Offset <= 40*f+0.3 && b.Offset+math.Max(b.Bars, b.LoopBars) > 40*f-0.3 && b.Offset > 40*f-9
		}) {
			t.Errorf("%s: the keepsake at bar 41 isn't heard", a.ID)
		}
		for id, share := range takenShare(t, doc, p) {
			if share > DefaultKeep+0.002 {
				t.Errorf("%s: %.1f%% of %s with a keepsake", a.ID, share*100, id)
			}
		}
	}
	doc.Angle, doc.Keep = "", 0.6
	p, _ := FirstPrint(doc, look, 5)
	more := takenShare(t, doc, p)
	doc.Keep = DefaultKeep
	q, _ := FirstPrint(doc, look, 5)
	less := takenShare(t, doc, q)
	for id := range more {
		if more[id] < less[id] {
			t.Errorf("turning Keep up used less of %s: %v then %v", id, less[id], more[id])
		}
	}
}

func TestAnglesDifferByThePlannersMeasure(t *testing.T) {
	doc, look := sheet(t)
	var views []plan.Candidate
	var names []string
	for _, a := range angles.All {
		doc.Angle = a.ID
		p, err := FirstPrint(doc, look, 2)
		if err != nil {
			t.Fatalf("%s: %v", a.ID, err)
		}
		v, ok := View(doc, p, look)
		if !ok {
			t.Fatalf("%s: the planner can't read it", a.ID)
		}
		views, names = append(views, v), append(names, a.ID)
	}
	low, sum, n := 1.0, 0.0, 0
	pair := ""
	for i := range views {
		for j := i + 1; j < len(views); j++ {
			d := plan.Distance(views[i], views[j])
			sum, n = sum+d, n+1
			if d < low {
				low, pair = d, names[i]+" vs "+names[j]
			}
		}
	}
	t.Logf("distance between angles: mean %.2f, least %.2f (%s)", sum/float64(n), low, pair)
	if low < 0.15 || sum/float64(n) < 0.35 {
		t.Errorf("angles are too alike: mean %.2f, least %.2f (%s)", sum/float64(n), low, pair)
	}
}

func TestAPullDiffersFromTheWall(t *testing.T) {
	doc, look := sheet(t)
	first, _ := FirstPrint(doc, look, 1)
	doc.Prints = []Print{first}
	second, err := FirstPrint(doc, look, 1)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := View(doc, first, look)
	b, _ := View(doc, second, look)
	if d := plan.Distance(a, b); d < 0.1 {
		t.Errorf("the second print is the first again (%.2f)", d)
	}
}

func TestDrumOneShotsBecomeAPattern(t *testing.T) {
	doc, look := sheet(t)
	doc.Sounds = []Sound{}
	for _, kind := range []string{"kick", "hat"} {
		p := t.TempDir() + "/" + kind + ".wav"
		writeFile(t, p)
		doc.Sounds = append(doc.Sounds, Sound{ID: "s-" + kind, Path: p, Kind: "one-shot", Hit: kind, Use: "must"})
	}
	p, err := FirstPrint(doc, look, 4)
	if err != nil {
		t.Fatal(err)
	}
	hits := map[string]int{}
	for _, b := range p.Blocks {
		if isDrumBlock(b.ID) {
			hits[b.Source]++
		}
	}
	if hits["s-hat"] < 8 {
		t.Errorf("no pattern: %v", hits)
	}
	built := BuildScore(doc, p, look)
	if br := floor.NewChecker(built.Score, built.Tracks).Check(built.Score.Blocks); len(br) > 0 {
		t.Errorf("the pattern breaks the floor: %v", br[0])
	}
}

func writeFile(t *testing.T, path string) {
	t.Helper()
	if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestAThreadPrintStillEndsOnItsEnding(t *testing.T) {
	doc, look := sheet(t)
	usable := UsableGroups(doc, look)
	doc.Handshakes = []Handshake{{ID: "h", Kind: "same-word", A: usable[0].ID, B: usable[1].ID, ABar: 20, BBar: 40, Bars: 2}}
	for seed := range int64(5) {
		p, err := Pull(doc, look, PrintOptions{Seed: seed + 1, Handshake: "h"})
		if err != nil {
			t.Fatal(err)
		}
		last := p.Sections[len(p.Sections)-1]
		if last.Name == "Where they meet" && len(p.Sections) > 2 {
			t.Errorf("seed %d ends on the meeting", seed+1)
		}
		end := 0.0
		for i, s := range p.Sections {
			if math.Abs(s.Bar-end) > 1e-6 {
				t.Errorf("seed %d: section %d starts at %v, want %v", seed+1, i, s.Bar, end)
			}
			end += s.Bars
		}
	}
}
