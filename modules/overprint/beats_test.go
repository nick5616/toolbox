package overprint

import (
	"slices"
	"testing"

	"toolbox/core/arrange"
)

func TestEachSectionHasItsOwnPattern(t *testing.T) {
	doc, _ := sheetOf(t, map[string]float64{"Alpha": 118})
	for _, h := range []string{"kick", "snare", "hat"} {
		doc.Sounds = append(doc.Sounds, Sound{ID: h, Path: "/" + h + ".wav", Kind: "one-shot", Hit: h, Use: "can"})
	}
	song := doc.Groups[0].Tracks[0].ID
	p := Print{ID: "p", BPM: 120, Bars: 40, Seed: 3, Blocks: []arrange.Block{{ID: "x", Source: song, Bars: 40}}}
	for i, n := range []string{"Intro", "Verse", "Chorus", "Breakdown", "Chorus"} {
		p.Sections = append(p.Sections, arrange.Section{ID: string(rune('a' + i)), Name: n, Bar: float64(i * 8), Bars: 8})
	}
	doc.Prints = []Print{p}
	s := &Service{m: &Module{}}
	hits := func(d Document) map[string]int {
		n, ids := map[string]int{}, []string{}
		for _, b := range d.Prints[0].Blocks {
			if isDrumBlock(b.ID) {
				n[b.Section]++
				if slices.Contains(ids, b.ID) {
					t.Fatalf("two hits are called %s", b.ID)
				}
				ids = append(ids, b.ID)
			}
		}
		return n
	}
	whole, err := s.LayDrums(doc, "p", Drumming{Style: "auto", Room: 0.3, Seed: 5})
	if err != nil {
		t.Fatal(err)
	}
	was := hits(whole)
	if was["a"] != 0 || was["d"] != 0 || was["c"] == 0 || was["e"] == 0 {
		t.Errorf("the quiet parts should rest and the choruses play: %v", was)
	}
	got, err := s.LaySections(whole, "p", []string{"a", "e"}, "floor")
	if err != nil {
		t.Fatal(err)
	}
	now := hits(got)
	if now["a"] == 0 || now["b"] != was["b"] || now["c"] != was["c"] || now["d"] != 0 {
		t.Errorf("only the ones asked for change: %v to %v", was, now)
	}
	if got, _ = s.LaySections(got, "p", []string{"c", "e"}, "none"); hits(got)["c"]+hits(got)["e"] != 0 || hits(got)["a"] != now["a"] {
		t.Errorf("no pattern there: %v", hits(got))
	}
	// laying the whole print again keeps what was chosen for a section
	if got, _ = s.LayDrums(got, "p", *got.Prints[0].Drums); hits(got)["a"] == 0 || hits(got)["c"] != 0 {
		t.Errorf("the choices were forgotten: %v", hits(got))
	}
}
