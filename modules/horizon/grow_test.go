package horizon

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/render"
)

func fakePart(id string, role arrange.Role, bars float64) Part {
	return Part{
		ID: id, Path: "/sounds/" + id + ".wav", Name: id, Role: role, Bars: bars, Key: "D minor",
		Grid: arrange.Grid{BPM: 104, Steady: true, Confirmed: true, Confidence: 1}, Friends: []string{},
	}
}

func piece(parts ...Part) Document {
	d := NewDocument()
	d.TempoBPM = 104
	d.Key = "D minor"
	d.Parts = parts
	return d
}

func band() Document {
	return piece(
		fakePart("drums", arrange.RoleDrums, 4), fakePart("bass", arrange.RoleBass, 4),
		fakePart("chords", arrange.RoleMusic, 4), fakePart("lead", arrange.RoleLead, 4),
	)
}

func stroke(bars float64, heights ...float64) []arrange.Point {
	out := []arrange.Point{}
	for i, h := range heights {
		out = append(out, arrange.Point{Bar: bars * float64(i) / float64(len(heights)-1), Height: h, Density: h})
	}
	return out
}

func playing(blocks []arrange.Block, from, to float64) map[string]bool {
	m := map[string]bool{}
	for _, b := range blocks {
		if !b.Muted && b.Bar < to-1e-9 && b.Bar+b.Bars > from+1e-9 {
			m[b.Source] = true
		}
	}
	return m
}

func breaks(d Document, blocks []arrange.Block) []arrange.Break {
	return floor.NewChecker(ScoreOf(&d), nil).Check(blocks)
}

func TestGrowFollowsTheStroke(t *testing.T) {
	d := band()
	d.Horizon = stroke(64, 0.15, 0.95, 0.15)
	res := Grow(d, nil, d.ActiveID, 3)
	p := res.Path
	if p.Bars != 64 {
		t.Fatalf("bars = %v, want 64", p.Bars)
	}
	low := len(playing(p.Blocks, 0, 8))
	high := len(playing(p.Blocks, 24, 32))
	if low >= high {
		t.Fatalf("parts at the low start %d, at the summit %d", low, high)
	}
	for _, b := range p.Blocks {
		if b.Bar < 0 || b.Bar+b.Bars > 64+1e-9 || b.Bars <= 0 {
			t.Errorf("block %s outside the song: %v+%v", b.ID, b.Bar, b.Bars)
		}
	}
	if got := breaks(d, p.Blocks); len(got) > 0 {
		t.Fatalf("broke the floor: %v", got)
	}
	if len(p.Sections) == 0 || len(res.Plots) != 0 {
		t.Fatalf("sections %d, plots %d", len(p.Sections), len(res.Plots))
	}
}

func TestGrowIsRepeatable(t *testing.T) {
	d := band()
	d.Horizon = stroke(96, 0.2, 0.8, 0.5, 1, 0.1)
	a, _ := json.Marshal(Grow(d, nil, d.ActiveID, 9))
	b, _ := json.Marshal(Grow(d, nil, d.ActiveID, 9))
	c, _ := json.Marshal(Grow(d, nil, d.ActiveID, 10))
	if string(a) != string(b) {
		t.Fatal("the same seed gave two songs")
	}
	if string(a) == string(c) {
		t.Fatal("another seed gave the same song")
	}
}

func TestThePinIsExactlyAsMadeAndHeldBack(t *testing.T) {
	d := band()
	d.Pin = &Pin{Bar: -1, Bars: 8, Parts: []string{"drums", "bass", "chords", "lead"}, Name: "the good bit"}
	d.Horizon = stroke(64, 0.3, 0.4, 0.6, 1, 0.3)
	res := Grow(d, nil, d.ActiveID, 1)
	if res.Pin == nil || res.Pin.Bar < 40 || res.Pin.Bar > 48 {
		t.Fatalf("the pin should sit on the summit, got %+v", res.Pin)
	}
	at := res.Pin.Bar
	if got := playing(res.Path.Blocks, at, at+8); len(got) != 4 {
		t.Fatalf("pin plays %v", got)
	}
	for _, b := range res.Path.Blocks {
		for _, pt := range b.Bloom {
			bar := b.Bar + pt.At
			if bar >= at && bar <= at+8 && pt.V != arrange.DialBloom {
				t.Errorf("%s is at %v inside the pin", b.Source, pt.V)
			}
			if bar < at && pt.V > arrange.DialBloom {
				t.Errorf("%s overgrows before the pin", b.Source)
			}
		}
	}
	// The star (the lead) is not heard with everything before its moment.
	for bar := 0.0; bar < at; bar += 4 {
		if got := playing(res.Path.Blocks, bar, bar+4); len(got) == 4 {
			t.Errorf("the whole pin was given away at bar %v", bar)
		}
	}
}

func TestLockedThingsNeverMove(t *testing.T) {
	d := band()
	d.Horizon = stroke(64, 0.5, 0.9, 0.4)
	d.Paths[0] = Grow(d, nil, d.ActiveID, 1).Path
	locked := d.Paths[0].Blocks[2]
	d.Paths[0].Locked = []string{locked.ID, "bass"}
	bass := []arrange.Block{}
	for _, b := range d.Paths[0].Blocks {
		if b.Source == "bass" {
			bass = append(bass, b)
		}
	}
	d.Horizon = stroke(32, 0.1, 0.1) // a shorter, flatter song
	for seed := int64(2); seed < 12; seed++ {
		p := Grow(d, nil, d.ActiveID, seed).Path
		find := func(id string) *arrange.Block {
			i := slices.IndexFunc(p.Blocks, func(b arrange.Block) bool { return b.ID == id })
			if i < 0 {
				return nil
			}
			return &p.Blocks[i]
		}
		for _, want := range append(bass, locked) {
			got := find(want.ID)
			if got == nil {
				t.Fatalf("seed %d: locked block %s is gone", seed, want.ID)
			}
			a, _ := json.Marshal(want)
			b, _ := json.Marshal(*got)
			if string(a) != string(b) {
				t.Fatalf("seed %d: locked block %s moved", seed, want.ID)
			}
		}
		n := 0
		for _, b := range p.Blocks {
			if b.Source == "bass" {
				n++
			}
		}
		if n != len(bass) {
			t.Fatalf("seed %d: the locked bass grew new blocks", seed)
		}
		if !slices.Equal(p.Locked, d.Paths[0].Locked) {
			t.Fatal("locks were forgotten")
		}
	}
}

func TestLeaveAsIsOnlyLevelAndFades(t *testing.T) {
	d := band()
	for i := range d.Parts {
		d.Parts[i].LeaveAs = true
	}
	d.Horizon = stroke(96, 0.1, 1, 0.2, 0.9, 0.1)
	for _, b := range Grow(d, nil, d.ActiveID, 4).Path.Blocks {
		if len(b.Bloom) > 0 || b.Stage != "" || len(b.Moves) > 0 || b.Speed != 0 || b.Reverse || b.Shift != 0 {
			t.Fatalf("%s was changed: %+v", b.Source, b)
		}
	}
}

func TestOneLoopBecomesAPieceThatKeepsChanging(t *testing.T) {
	d := piece(fakePart("chords", arrange.RoleMusic, 4))
	d.Horizon = stroke(64, 0.4, 0.6, 0.5)
	p := Grow(d, nil, d.ActiveID, 1).Path
	seen := map[string]bool{}
	stages := 0
	for _, b := range p.Blocks {
		if b.Stage != "" {
			stages++
		}
		for _, pt := range b.Bloom {
			seen[string(rune('a'+int(math.Round(pt.V))))] = true
		}
	}
	if stages < 2 || len(seen) < 3 {
		t.Fatalf("%d other stages, %d dial positions: it sounds like a loop", stages, len(seen))
	}
}

func TestTwoKitsNeverPlayTogether(t *testing.T) {
	d := piece(fakePart("drums", arrange.RoleDrums, 4), fakePart("hats", arrange.RoleDrums, 4), fakePart("bass", arrange.RoleBass, 4), fakePart("sub", arrange.RoleBass, 4), fakePart("keys", arrange.RoleMusic, 4))
	d.Horizon = stroke(64, 0.9, 1)
	p := Grow(d, nil, d.ActiveID, 1).Path
	if got := breaks(d, p.Blocks); len(got) > 0 {
		t.Fatalf("broke the floor: %v", got)
	}
}

func TestTooFarToStretchIsSaid(t *testing.T) {
	fast := fakePart("fast", arrange.RoleMusic, 4)
	fast.Grid.BPM = 140
	d := piece(fakePart("drums", arrange.RoleDrums, 4), fast)
	d.Horizon = stroke(32, 0.8, 0.8)
	res := Grow(d, nil, d.ActiveID, 1)
	if playing(res.Path.Blocks, 0, 32)["fast"] || len(res.Notes) == 0 {
		t.Fatalf("expected the fast loop to be left out and said: %v", res.Notes)
	}
}

func TestMutedPartsStayOutAndSketchesGetPlots(t *testing.T) {
	d := band()
	d.Paths[0].Blocks = []arrange.Block{{ID: "x", Source: "lead", Bars: 8, Muted: true}}
	d.Horizon = stroke(32, 0.8, 0.8)
	if playing(Grow(d, nil, d.ActiveID, 1).Path.Blocks, 0, 32)["lead"] {
		t.Fatal("a muted part came back")
	}

	empty := piece()
	empty.Horizon = stroke(64, 0.1, 0.9)
	res := Grow(empty, nil, empty.ActiveID, 1)
	if len(res.Plots) < 2 || res.Plots[0].Note == "" || res.Path.Bars != 64 {
		t.Fatalf("plots = %+v", res.Plots)
	}
	var total float64
	for _, p := range res.Plots {
		total += p.Bars
	}
	if total != 64 {
		t.Fatalf("plots cover %v bars", total)
	}
}

// Random documents and strokes never break the floor, and always plan.
func TestRandomGrowthKeepsTheFloor(t *testing.T) {
	r := rand.New(rand.NewPCG(1, 2))
	roles := []arrange.Role{arrange.RoleDrums, arrange.RoleBass, arrange.RoleMusic, arrange.RoleLead, arrange.RoleTexture, arrange.RoleLeadVocal, arrange.RoleOneShot, arrange.RoleFX}
	for n := range 300 {
		var parts []Part
		for i := range r.IntN(8) + 1 {
			role := roles[r.IntN(len(roles))]
			bars := []float64{1, 2, 4, 8, 64}[r.IntN(5)]
			if role == arrange.RoleOneShot || role == arrange.RoleFX {
				bars = 0
			}
			p := fakePart(string(role)+string(rune('a'+i)), role, bars)
			p.LeaveAs = r.IntN(6) == 0
			parts = append(parts, p)
		}
		d := piece(parts...)
		var hs []float64
		for range r.IntN(8) + 2 {
			hs = append(hs, r.Float64())
		}
		d.Horizon = stroke(float64(8*(r.IntN(24)+1)), hs...)
		if r.IntN(2) == 0 {
			d.Pin = &Pin{Bar: -1, Bars: 8, Parts: []string{parts[0].ID}}
		}
		res := Grow(d, nil, d.ActiveID, int64(n))
		if got := breaks(d, res.Path.Blocks); len(got) > 0 {
			t.Fatalf("run %d broke the floor: %v", n, got)
		}
		d.Paths[0] = res.Path
		if _, err := render.Build(render.Input{Score: ScoreOf(&d)}); err != nil && len(res.Path.Blocks) > 0 {
			t.Fatalf("run %d doesn't plan: %v", n, err)
		}
	}
}

// A stroke that never climbs high still lets every part play somewhere.
func TestGrowHearsEveryPart(t *testing.T) {
	for seed := int64(1); seed <= 20; seed++ {
		d := NewDocument()
		d.TempoBPM = 104
		for i, r := range []arrange.Role{arrange.RoleDrums, arrange.RoleBass, arrange.RoleMusic, arrange.RoleLead} {
			d.Parts = append(d.Parts, Part{ID: fmt.Sprint("p", i), Name: string(r), Role: r, Bars: 4, Grid: arrange.Grid{BPM: 104, Steady: true, Confirmed: true}})
		}
		d.Horizon = []arrange.Point{{Bar: 0, Height: 0.1, Density: 0.6}, {Bar: 48, Height: 0.5, Density: 0.4}, {Bar: 96, Height: 0.7, Density: 0.4}, {Bar: 120, Height: 0.1, Density: 0.7}}
		res := Grow(d, nil, "root", seed)
		heard := map[string]bool{}
		for _, b := range res.Path.Blocks {
			heard[b.Source] = true
		}
		if len(heard) != 4 {
			t.Fatal("seed", seed, "only", heard)
		}
	}
}

// One 4-bar loop becomes a two-minute piece that goes somewhere: its Bloom and
// its level travel with the stroke.
func TestGrowOneSoundTravels(t *testing.T) {
	for seed := int64(1); seed <= 20; seed++ {
		d := piece(fakePart("chords", arrange.RoleMusic, 4))
		d.Horizon = stroke(64, 0.15, 0.4, 0.85, 0.35, 0.95, 0.15)
		res := Grow(d, nil, "root", seed)
		lo, hi, quiet, loud := 5.0, -1.0, 0.0, -100.0
		for _, b := range res.Path.Blocks {
			for _, p := range b.Bloom {
				lo, hi = math.Min(lo, p.V), math.Max(hi, p.V)
			}
			for _, p := range b.Gain {
				quiet, loud = math.Min(quiet, p.V), math.Max(loud, p.V)
			}
		}
		if hi-lo < 3 || loud-quiet < 6 {
			t.Fatal("seed", seed, "bloom", lo, hi, "level", quiet, loud)
		}
	}
}

func TestNoLoopGoesMissingWithoutAWord(t *testing.T) {
	parts := []Part{
		fakePart("drums", arrange.RoleDrums, 4), fakePart("bass", arrange.RoleBass, 4),
		fakePart("long", arrange.RoleMusic, 56), fakePart("chords", arrange.RoleMusic, 4),
		fakePart("bed", arrange.RoleTexture, 4), fakePart("lead", arrange.RoleLead, 4),
		fakePart("other lead", arrange.RoleLead, 4), fakePart("voice", arrange.RoleLeadVocal, 4),
	}
	parts[5].Key = "Ab major"
	d := piece(parts...)
	d.Horizon = stroke(48, 0.2, 0.7, 0.2)
	for seed := range int64(20) {
		res := Grow(d, nil, d.ActiveID, seed)
		for _, p := range parts {
			used := slices.ContainsFunc(res.Path.Blocks, func(b arrange.Block) bool { return b.Source == p.ID })
			said := slices.ContainsFunc(res.Notes, func(n string) bool { return strings.Contains(n, p.ID) })
			if !used && !said {
				t.Fatalf("seed %d: %s is nowhere and nothing says so: %v", seed, p.ID, res.Notes)
			}
		}
	}
}
