package dares

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
)

type doc struct {
	name string
	in   Input
}

func part(id, name string, role arrange.Role, bars float64) Part {
	return Part{ID: id, Name: name, Role: role, Bars: bars}
}

func block(id, source string, bar, bars float64) arrange.Block {
	return arrange.Block{ID: id, Source: source, Bar: bar, Bars: bars, Loop: true}
}

func input(parts []Part, blocks []arrange.Block, bars float64) Input {
	score := arrange.Score{TempoBPM: 120, Bars: bars}
	loud := map[string]float64{}
	for i, p := range parts {
		score.Sources = append(score.Sources, arrange.Source{
			ID: p.ID, Name: p.Name, Role: p.Role, Bars: p.Bars, LeaveAs: p.LeaveAs,
			Grid: arrange.Grid{BPM: 120, Steady: true, Confirmed: true, Confidence: 1},
		})
		loud[p.ID] = -10 - float64((i*5)%13)
	}
	return Input{Parts: parts, Blocks: blocks, Bars: bars, Pin: -1, Loud: loud, Check: floor.NewChecker(score, nil), Seed: 3}
}

// Typical documents: a grown band song, an electronic loop piece with a voice,
// and a small one.
func typical() []doc {
	band := []Part{part("dr", "Kit", drums, 4), part("ba", "Low one", bass, 4), part("ch", "Chords", music, 4), part("le", "Whistle", lead, 4), part("pa", "Fog pad", pad, 8), part("hit", "Clang", arrange.RoleOneShot, 0)}
	song := input(band, []arrange.Block{
		block("1", "ch", 0, 64), block("2", "dr", 8, 24), block("3", "dr", 40, 24), block("4", "ba", 16, 48), block("5", "le", 24, 16),
		block("6", "le", 48, 16), block("7", "pa", 0, 32), {ID: "8", Source: "hit", Bar: 24, Bars: 1},
	}, 64)
	voiced := []Part{part("dr", "Drum machine", drums, 4), part("ba", "Sub", bass, 2), part("vo", "Her voice", voice, 16), part("sy", "Saws", music, 8)}
	vsong := input(voiced, []arrange.Block{block("1", "sy", 0, 48), block("2", "dr", 8, 40), block("3", "ba", 8, 40), {ID: "4", Source: "vo", Bar: 16, Bars: 16, Loop: true}, {ID: "5", Source: "vo", Bar: 32, Bars: 16, Loop: true}}, 48)
	vsong.Pin = 32
	small := input(band[:3], []arrange.Block{block("1", "ch", 0, 32), block("2", "dr", 8, 24), block("3", "ba", 16, 16)}, 32)
	return []doc{{"band", song}, {"voiced", vsong}, {"small", small}}
}

func TestDeckIsBigAndDistinct(t *testing.T) {
	ids := IDs()
	if len(ids) < 40 {
		t.Fatalf("%d dares", len(ids))
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			t.Errorf("%s twice", id)
		}
		seen[id] = true
	}
}

// Every dare applies to at least one typical piece, names something, keeps every
// promise it doesn't declare, and leaves what it was given untouched.
func TestEveryDare(t *testing.T) {
	docs := typical()
	cards := map[string]string{}
	for _, id := range IDs() {
		applied := 0
		for _, d := range docs {
			before, _ := json.Marshal(d.in.Blocks)
			out, ok := Apply(id, d.in)
			after, _ := json.Marshal(d.in.Blocks)
			if string(before) != string(after) {
				t.Errorf("%s/%s changed its input", id, d.name)
			}
			if !ok {
				continue
			}
			applied++
			if d.name == "band" {
				cards[id] = out.Card
			}
			if !strings.HasSuffix(out.Card, ".") || out.Aside == "" || out.Listen < 0 || out.Listen >= out.Bars {
				t.Errorf("%s/%s: card %q aside %q listen %v of %v", id, d.name, out.Card, out.Aside, out.Listen, out.Bars)
			}
			ids := map[string]bool{}
			for _, b := range out.Blocks {
				if b.Bar < -eps || b.Bars <= 0 || b.Offset < -eps || b.Bar+b.Bars > out.Bars+eps {
					t.Errorf("%s/%s: bad block %+v", id, d.name, b)
				}
				if ids[b.ID] {
					t.Errorf("%s/%s: two blocks called %s", id, d.name, b.ID)
				}
				ids[b.ID] = true
			}
			// legal, or said out loud: what is left to complain about was there before
			was := len(d.in.Check.Check(d.in.Blocks))
			if now := d.in.Check.Check(out.Blocks); len(now) > was {
				t.Errorf("%s/%s breaks without saying: %+v", id, d.name, now)
			}
			// the same seed deals the same song
			again, _ := Apply(id, d.in)
			a, _ := json.Marshal(out)
			b, _ := json.Marshal(again)
			if string(a) != string(b) {
				t.Errorf("%s/%s isn't repeatable", id, d.name)
			}
		}
		if applied == 0 {
			t.Errorf("%s never applies", id)
		}
	}
	t.Logf("%d cards on the band song", len(cards))
	for id, c := range cards {
		t.Log(fmt.Sprintf("%-20s %s", id, c))
	}
}

func TestSplitKeepsTheLoopInStep(t *testing.T) {
	in := input([]Part{part("a", "A", music, 4)}, []arrange.Block{block("1", "a", 0, 16)}, 16)
	s := newSheet(in)
	s.split(6)
	want := [][4]float64{{0, 6, 0, 1}, {6, 2, 2, 0}, {8, 8, 0, 1}}
	if len(s.blocks) != 3 {
		t.Fatalf("%+v", s.blocks)
	}
	for i, w := range want {
		b := s.blocks[i]
		loop := 0.0
		if b.Loop {
			loop = 1
		}
		if b.Bar != w[0] || b.Bars != w[1] || b.Offset != w[2] || loop != w[3] {
			t.Errorf("piece %d: %+v", i, b)
		}
	}
}

func TestKeptCardsComeUpMore(t *testing.T) {
	if Weight(Stat{Dealt: 3, Kept: 3}) <= Weight(Stat{}) || Weight(Stat{Dealt: 3}) >= Weight(Stat{}) {
		t.Fatal("weights")
	}
	in := typical()[0].in
	var recent []string
	seen := map[string]bool{}
	for i := range 12 {
		in.Seed = int64(i)
		d, ok := Deal(in, nil, recent)
		if !ok {
			t.Fatal("nothing to deal")
		}
		if len(recent) > 0 && recent[len(recent)-1] == d.ID {
			t.Errorf("%s twice in a row", d.ID)
		}
		recent = append(recent, d.ID)
		seen[d.ID] = true
	}
	if len(seen) < 8 {
		t.Errorf("only %d different cards in 12", len(seen))
	}
}

// A card seen twice lately counts from the last time, not the first.
func TestTheLastCardIsNotDealtAgain(t *testing.T) {
	in := typical()[0].in
	for i := range 200 {
		in.Seed = int64(i)
		first, _ := Deal(in, nil, nil)
		recent := []string{first.ID, "x", "y", first.ID}
		if d, _ := Deal(in, nil, recent); d.ID == first.ID {
			t.Fatalf("seed %d: %s came straight back", i, d.ID)
		}
	}
}
