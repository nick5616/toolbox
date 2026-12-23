package overprint

import (
	"math"
	"os"
	"testing"

	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/plan"
)

func TestAPullIsTheSameTwiceAndKeepsItsPromises(t *testing.T) {
	doc, look := sheet(t)
	for seed := range int64(3) {
		p, err := FirstPrint(doc, look, seed+1)
		if err != nil {
			t.Fatal(err)
		}
		built := BuildScore(doc, p, look)
		if br := floor.NewChecker(built.Score, built.Tracks).Check(built.Score.Blocks); len(br) > 0 {
			t.Errorf("seed %d breaks the floor: %v", seed+1, br[0])
		}
		if p.Reason == "" || p.Name == "" || len(p.Sections) == 0 || p.Bars*240/p.BPM < 60 {
			t.Errorf("seed %d: %q, %v bars: %s", seed+1, p.Name, p.Bars, p.Reason)
		}
		again, _ := FirstPrint(doc, look, seed+1)
		if len(again.Blocks) != len(p.Blocks) || again.Reason != p.Reason {
			t.Errorf("seed %d isn't the same print twice", seed+1)
		}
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
