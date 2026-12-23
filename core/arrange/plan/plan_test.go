package plan

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
)

func src(id string, role arrange.Role, bars float64) arrange.Source {
	return arrange.Source{ID: id, Path: "/s/" + id + ".wav", Name: id, Role: role, Bars: bars, Grid: arrange.Grid{BPM: 120, Steady: true, Confirmed: true, Confidence: 1}}
}

// track makes a hand analysis: chords in every beat, sung lines, notes.
func track(r *rand.Rand, role arrange.Role, bars float64) *arrange.Track {
	t := &arrange.Track{Version: 1, DurationMs: bars * 2000, Grid: arrange.Grid{BPM: 120, Steady: true, Confirmed: true, Confidence: 1}}
	for beat := 0; beat < int(bars*4); beat++ {
		row := make([]float32, 12)
		row[r.IntN(12)], row[r.IntN(12)] = 1, 0.8
		t.Chroma = append(t.Chroma, row)
	}
	if role == arrange.RoleLeadVocal || role == arrange.RoleBackingVocal {
		for at := 500.0 * r.Float64(); at < bars*2000; at += 2000 * float64(1+r.IntN(3)) {
			end := min(bars*2000, at+800+2500*r.Float64())
			t.Phrases = append(t.Phrases, arrange.Phrase{StartMs: at, EndMs: end})
		}
	}
	if role == arrange.RoleLeadVocal || role == arrange.RoleLead {
		for at := 0.0; at < bars*2000; at += 1000 {
			t.Notes = append(t.Notes, arrange.Note{AtMs: at, Ms: 700, Pitch: 60 + float64(r.IntN(12)), Amt: 1})
		}
	}
	return t
}

func band(sources ...arrange.Source) Input {
	return Input{Score: arrange.Score{TempoBPM: 120, Sources: sources}, Tracks: map[string]*arrange.Track{}, Seed: 1}
}

func four() Input {
	return band(src("drums", arrange.RoleDrums, 4), src("bass", arrange.RoleBass, 4), src("chords", arrange.RoleMusic, 4), src("lead", arrange.RoleLead, 4))
}

// opening is the band playing for eight bars.
func opening(in Input, ids ...string) Input {
	for _, id := range ids {
		in.Score.Blocks = append(in.Score.Blocks, arrange.Block{ID: "o-" + id, Source: id, Bar: 0, Bars: 8, Loop: true})
	}
	in.Score.Bars = 8
	return in
}

func legal(t *testing.T, in Input, c Candidate) {
	t.Helper()
	var all []arrange.Block
	for _, b := range in.Score.Blocks {
		if b.Bar < c.From {
			b.Bars = min(b.Bars, c.From-b.Bar)
			all = append(all, b)
		}
	}
	all = append(all, c.Blocks...)
	for _, b := range c.Blocks {
		if b.Bars <= 0 || b.Bar < c.From-1e-9 || b.Bar+b.Bars > c.From+c.Bars+1e-9 {
			t.Fatalf("block %s at %v+%v outside %v+%v", b.ID, b.Bar, b.Bars, c.From, c.Bars)
		}
	}
	score := in.Score
	score.Blocks = nil
	if got := floor.NewChecker(score, in.Tracks).Check(all); len(got) > 0 {
		t.Fatalf("broke the floor (%s, %v): %v", c.Reason, c.Moves, got)
	}
}

func TestTenThousandVersionsKeepTheFloor(t *testing.T) {
	start := time.Now()
	roles := []arrange.Role{arrange.RoleDrums, arrange.RoleDrums, arrange.RoleBass, arrange.RoleBass, arrange.RoleMusic, arrange.RoleLeadVocal, arrange.RoleBackingVocal, arrange.RoleLead, arrange.RoleTexture, arrange.RoleFX, arrange.RoleOneShot, arrange.RoleFullMix}
	total := 0
	for n := 0; total < 10_000; n++ {
		r := rand.New(rand.NewPCG(uint64(n), 7))
		in := band()
		in.Seed = int64(n)
		for k := range 1 + r.IntN(8) {
			role := roles[r.IntN(len(roles))]
			bars := []float64{4, 4, 8, 16, 32, 48}[r.IntN(6)]
			if role == arrange.RoleOneShot {
				bars = 0
			}
			s := src(fmt.Sprintf("p%d", k), role, bars)
			if r.IntN(5) == 0 {
				s.Group = "song"
			}
			s.LeaveAs = r.IntN(8) == 0
			if r.IntN(12) == 0 {
				s.Grid.BPM = []float64{90, 128, 150}[r.IntN(3)]
			}
			in.Score.Sources = append(in.Score.Sources, s)
			if bars > 0 && r.IntN(5) > 0 {
				in.Tracks[s.ID] = track(r, role, bars)
			}
		}
		if r.IntN(3) == 0 {
			in.Locks = []string{in.Score.Sources[0].ID}
		}
		if r.IntN(3) == 0 {
			in.Pin = &Pin{Bar: 8, Bars: 8, Parts: []string{in.Score.Sources[0].ID}}
		}
		if r.IntN(3) == 0 {
			in.Stroke = []arrange.Point{{Bar: 0, Height: r.Float64(), Density: r.Float64()}, {Bar: 64, Height: r.Float64(), Density: r.Float64()}}
		}
		rec := Recipe{Bars: []float64{8, 12, 16, 32, 10}[r.IntN(5)], Kind: []Kind{KindAny, KindStay, KindTurn, KindLeap}[r.IntN(4)], End: r.IntN(5) == 0, Tries: 100}
		if r.IntN(2) == 0 {
			// Something legal already playing.
			first := Grow(in, Recipe{Bars: 8, Tries: 4})
			if len(first) > 0 {
				in.Score.Blocks = first[0].Blocks
				rec.From = first[0].Bars
			}
		}
		for _, c := range Grow(in, rec) {
			legal(t, in, c)
			total++
		}
		if n > 2000 {
			t.Fatalf("only %d versions", total)
		}
	}
	t.Logf("%d versions checked in %v", total, time.Since(start))
}

func TestSameSeedSameVersions(t *testing.T) {
	r := rand.New(rand.NewPCG(3, 3))
	in := opening(band(src("drums", arrange.RoleDrums, 4), src("bass", arrange.RoleBass, 4), src("voice", arrange.RoleLeadVocal, 16), src("keys", arrange.RoleMusic, 32), src("hit", arrange.RoleOneShot, 0)), "drums", "keys")
	for _, s := range in.Score.Sources {
		if s.Bars > 0 {
			in.Tracks[s.ID] = track(r, s.Role, s.Bars)
		}
	}
	run := func(seed int64) string {
		in.Seed = seed
		rec := Recipe{From: 8, Bars: 32}
		got := Grow(in, rec)
		picks := Pick(got, 3, nil)
		picks = append(picks, Mutate(in, rec, picks[0], 0.7, 5), Cross(in, rec, picks[0], picks[1], 6))
		b, err := json.Marshal(picks)
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range picks {
			legal(t, in, c)
		}
		return string(b)
	}
	a := run(11)
	for range 3 {
		if run(11) != a {
			t.Fatal("same seed, different versions")
		}
	}
	if run(12) == a {
		t.Fatal("another seed changed nothing")
	}
}

func TestPickedVersionsDiffer(t *testing.T) {
	in := opening(band(src("drums", arrange.RoleDrums, 4), src("bass", arrange.RoleBass, 4), src("chords", arrange.RoleMusic, 4), src("lead", arrange.RoleLead, 4), src("pad", arrange.RoleTexture, 8), src("perc", arrange.RoleFX, 0)), "drums", "chords")
	worstPick, typical := 1.0, 0.0
	const runs = 8
	for seed := range runs {
		in.Seed = int64(seed)
		all := Grow(in, Recipe{From: 8, Bars: 32})
		if len(all) < 200 {
			t.Fatalf("only %d distinct versions", len(all))
		}
		nine := Pick(all, 9, nil)
		if len(nine) != 9 {
			t.Fatalf("picked %d", len(nine))
		}
		least, mean := 1.0, 0.0
		for i := range nine {
			for j := range i {
				d := Distance(nine[i], nine[j])
				least = min(least, d)
				mean += d / 36
			}
		}
		random := 0.0
		for i := range 36 {
			random += Distance(all[i], all[i+100]) / 36
		}
		worstPick = min(worstPick, least)
		typical += random / runs
		if mean < random {
			t.Errorf("seed %d: the nine are no more different than any nine (%.2f < %.2f)", seed, mean, random)
		}
		t.Logf("seed %d: %d versions, nine picked: nearest pair %.2f, mean %.2f; any two %.2f", seed, len(all), least, mean, random)
		if nine[2].Outside != true || nine[0].Outside {
			t.Errorf("one in three should be from outside taste")
		}
	}
	if worstPick < 0.2 {
		t.Errorf("two of nine are nearly the same: %.2f", worstPick)
	}
	t.Logf("nearest pair ever %.2f, typical pair %.2f", worstPick, typical)
}

type likes struct{ feature int }

func (l likes) Weight(f []float64) float64 { return 0.05 + 3*f[l.feature] }

func TestTasteLeansButNeverClosesIn(t *testing.T) {
	in := opening(four(), "drums", "chords")
	all := Grow(in, Recipe{From: 8, Bars: 16})
	bloom := slices.Index(FeatureNames, "bloom")
	mean := func(c []Candidate, outside bool) (m float64) {
		n := 0
		for _, x := range c {
			if x.Outside == outside {
				m += x.Features[bloom]
				n++
			}
		}
		return m / float64(n)
	}
	got := Pick(all, 9, likes{bloom})
	if mean(got, false) <= mean(got, true) {
		t.Errorf("taste %.2f, outside %.2f", mean(got, false), mean(got, true))
	}
	if len(all[0].Features) != NumFeatures {
		t.Fatal("feature vector length")
	}
}

func TestKinds(t *testing.T) {
	in := opening(four(), "drums", "chords")
	for _, kind := range []Kind{KindStay, KindTurn, KindLeap} {
		got := Grow(in, Recipe{From: 8, Bars: 16, Kind: kind, Lengths: []float64{8, 12, 16}})
		if len(got) < 30 {
			t.Fatalf("%s: %d versions", kind, len(got))
		}
		for _, c := range got {
			legal(t, in, c)
			on := map[string]bool{}
			for _, b := range c.Blocks {
				on[b.Source] = true
				if kind == KindStay && (b.Stage != "" || b.Speed != 0) {
					t.Fatalf("stay transformed %v", b)
				}
			}
			if kind == KindStay && (len(on) != 2 || !on["drums"] || !on["chords"]) {
				t.Fatalf("stay changed who plays: %v (%v)", on, c.Moves)
			}
		}
		t.Logf("%s: %q", kind, got[0].Reason)
	}
}

func TestLocksAndLeaveAs(t *testing.T) {
	in := opening(four(), "drums", "chords")
	in.Score.Sources[2].LeaveAs = true
	in.Locks = []string{"drums", "mine"}
	in.Score.Blocks = append(in.Score.Blocks, arrange.Block{ID: "mine", Source: "lead", Bar: 10, Bars: 4, Offset: 0, Loop: true})
	for _, c := range Grow(in, Recipe{From: 8, Bars: 16}) {
		found := false
		drums := 0.0
		for _, b := range c.Blocks {
			switch b.Source {
			case "drums":
				drums += b.Bars
				if len(b.Moves) > 0 || len(b.Bloom) > 0 || b.Speed != 0 || b.Stage != "" {
					t.Fatalf("locked part changed: %+v", b)
				}
			case "chords":
				if len(b.Moves) > 0 || len(b.Bloom) > 0 || b.Speed != 0 || b.Stage != "" {
					t.Fatalf("left as is, changed: %+v", b)
				}
			}
			if b.ID == "mine" {
				found = b.Bar == 10 && b.Bars == 4 && len(b.Moves) == 0
			}
		}
		if !found || drums < c.Bars {
			t.Fatalf("locks lost: block %v, drums %v of %v", found, drums, c.Bars)
		}
	}
}

func TestSpeed(t *testing.T) {
	r := rand.New(rand.NewPCG(9, 9))
	in := band(src("drums", arrange.RoleDrums, 4), src("drums2", arrange.RoleDrums, 8), src("bass", arrange.RoleBass, 4), src("keys", arrange.RoleMusic, 32),
		src("lead", arrange.RoleLead, 16), src("voice", arrange.RoleLeadVocal, 48), src("back", arrange.RoleBackingVocal, 32), src("pad", arrange.RoleTexture, 8))
	for _, s := range in.Score.Sources {
		in.Tracks[s.ID] = track(r, s.Role, s.Bars)
	}
	Grow(in, Recipe{Bars: 8, Tries: 8})
	start := time.Now()
	got := Grow(in, Recipe{Bars: 100})
	picks := Pick(got, 9, nil)
	t.Logf("100 bars, 8 parts: %d versions, 9 picked in %v", len(got), time.Since(start))
	for _, c := range picks {
		legal(t, in, c)
	}
}

// A stored print (blocks only) can still be bred from, and a saved Jam move
// and a move registered for one call are used.
func TestStoredPrintsAndExtraMoves(t *testing.T) {
	in := opening(four(), "drums", "chords")
	rec := Recipe{From: 8, Bars: 16}
	picks := Pick(Grow(in, rec), 2, nil)
	stored := func(c Candidate) Candidate { return Candidate{Blocks: c.Blocks, From: c.From, Bars: c.Bars} }
	for seed := range int64(20) {
		legal(t, in, Mutate(in, rec, stored(picks[0]), 1, seed))
		legal(t, in, Cross(in, rec, stored(picks[0]), stored(picks[1]), seed))
	}
	in.Saved = []SavedMove{{ID: "g1", Name: "wobble", Bars: 2}}
	saved := Grow(in, Recipe{From: 8, Bars: 16, Only: []string{"saved:g1"}})
	if len(saved) == 0 || !slices.ContainsFunc(saved[0].Blocks, func(b arrange.Block) bool {
		return slices.ContainsFunc(b.Moves, func(m arrange.Move) bool { return m.Kind == arrange.MoveSaved && m.Ref == "g1" })
	}) {
		t.Fatal("the saved move was never used")
	}
	extra := MoveDef{Name: "hush", Family: Slow, Often: 1, Say: 99, Apply: func(d *Draft, _ *rand.Rand) (string, bool) {
		for p := range d.Phrases() {
			d.Cell(0, p).Gain, d.Cell(0, p).GainTo = -12, -12
		}
		return "Shh.", true
	}}
	got := Grow(in, Recipe{From: 8, Bars: 16, Extra: []MoveDef{extra}, Only: []string{"hush"}})
	if len(got) == 0 || got[0].Reason != "Shh." {
		t.Fatal("the angle's own move was never used")
	}
}
