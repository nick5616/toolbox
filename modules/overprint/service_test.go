package overprint

import (
	"math"
	"strings"
	"testing"
	"unicode/utf8"

	"toolbox/core/arrange"
	"toolbox/modules/overprint/handshake"
)

func TestFindCutsTellsKicksFromHats(t *testing.T) {
	x := make([]float32, cutRate*6)
	burst := func(ms float64, hz float64, amp float64) {
		a := int(ms / 1000 * cutRate)
		for i := range cutRate / 5 {
			x[a+i] += float32(amp * math.Exp(-float64(i)/(cutRate*0.04)) * math.Sin(2*math.Pi*hz*float64(i)/cutRate))
		}
	}
	burst(500, 60, 0.9)
	burst(1000, 9000, 0.6)
	burst(1500, 900, 0.7)
	for i := 2 * cutRate; i < len(x); i++ { // a quiet bed to lift a texture from
		x[i] += float32(0.02 * math.Sin(2*math.Pi*300*float64(i)/cutRate))
	}
	got := map[string]int{}
	for _, c := range findCuts(x, []float64{500, 1000, 1500}) {
		got[c.Kind]++
		if c.Kind != "texture" && (c.To-c.From) < cutRate/10 {
			t.Errorf("%s is only %d samples", c.Kind, c.To-c.From)
		}
	}
	for _, k := range []string{"kick", "snare", "hat", "texture"} {
		if got[k] != 1 {
			t.Errorf("%s: %d, want 1 (%v)", k, got[k], got)
		}
	}
}

func TestRegridKeepsTheMoment(t *testing.T) {
	doc := NewDocument()
	doc.Groups = []SongGroup{{ID: "g", Grid: arrange.Grid{BPM: 100, FirstMs: 500}, Tracks: []Track{{ID: "t"}}}}
	p := Print{BPM: 100, Blocks: []arrange.Block{{Source: "t", Offset: 8}}}
	// Was 80 BPM from 0 ms: bar 8 began at 24 s, which is bar 9.8 of the new grid.
	got := regrid(doc, p, "g", arrange.Grid{BPM: 80})
	ms := 500 + got.Blocks[0].Offset*2400
	if math.Abs(ms-24000) > 600 {
		t.Fatalf("offset %v plays at %v ms, want 24000", got.Blocks[0].Offset, ms)
	}
	if p.Blocks[0].Offset != 8 {
		t.Fatal("changed the print it was given")
	}
}

func TestReorderKeepsTheRarities(t *testing.T) {
	f := []handshake.Found{
		{Kind: handshake.Answer, A: "a", B: "b", ABar: 1, Rarity: 0.9},
		{Kind: handshake.Answer, A: "a", B: "b", ABar: 9, Rarity: 0.6},
	}
	reorder(f, []int{0, 1}, []int{2, 2, 7})
	if f[0].ABar != 9 || f[0].Rarity != 0.9 || f[1].Rarity != 0.6 {
		t.Fatalf("got %+v", f)
	}
}

func TestEveryKindOfThreadCanBeHeard(t *testing.T) {
	doc, look := sheet(t)
	usable := UsableGroups(doc, look)
	if len(usable) < 2 {
		t.Fatal("need two songs")
	}
	for _, kind := range []string{handshake.SameWord, handshake.SameTune, handshake.SameWalk, handshake.Answer, handshake.SameFeet, handshake.LockAndKey, handshake.SameBreath} {
		h := Handshake{ID: "h", Kind: kind, A: usable[0].ID, B: usable[1].ID, ABar: 4, BBar: 8, Bars: 2}
		p, err := moment(doc, h, look)
		if err != nil {
			t.Fatal(kind, err)
		}
		songs, _ := songsIn(doc, p.Blocks)
		if len(songs) != 2 {
			t.Errorf("%s: %d songs heard", kind, len(songs))
		}
		for _, b := range p.Blocks {
			if b.Bar+b.Bars > p.Bars+1e-9 {
				t.Errorf("%s: a block runs past the end", kind)
			}
		}
	}
}

func TestNotesKeepTheirPunctuation(t *testing.T) {
	got := describe(NewDocument(), Print{BPM: 100}, "A story", []string{"“x” is stretched"})
	if !utf8.ValidString(got) || !strings.Contains(got, "“x” is stretched.") {
		t.Fatalf("%q", got)
	}
}

func TestARetunedPrintSaysItsNewSpeed(t *testing.T) {
	was := "Straight over at 109 BPM, +2 semitones. Left a part out. “x” is stretched 15% to get to 109 BPM. Try only its drums."
	got := retold(was, Print{BPM: 100}, "")
	if got != "Straight over at 100 BPM. Left a part out." {
		t.Fatalf("%q", got)
	}
}
