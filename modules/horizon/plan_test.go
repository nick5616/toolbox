package horizon

import (
	"context"
	"encoding/json"
	"math"
	"math/rand/v2"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/mixfake"
	"toolbox/core/arrange/fixture"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/render"
)

// heard is a hand-made analysis of every part: chords on every beat, and
// sung lines with breaths for voices.
func heard(d Document, seed uint64) Planning {
	r := rand.New(rand.NewPCG(seed, 5))
	with := Planning{Tracks: map[string]*arrange.Track{}}
	for _, p := range d.Parts {
		if p.Bars <= 0 {
			continue
		}
		ms := 240000 / p.Grid.BPM
		t := &arrange.Track{Version: 1, DurationMs: p.Bars * ms, Grid: p.Grid}
		for beat := range int(p.Bars * 4) {
			row := make([]float32, 12)
			root := []int{2, 10, 5, 0}[(beat/4)%4]
			row[root], row[(root+7)%12] = 1, 0.8
			t.Chroma = append(t.Chroma, row)
		}
		if p.Role == arrange.RoleLeadVocal {
			for at := 300.0; at < t.DurationMs; at += 2 * ms {
				t.Phrases = append(t.Phrases, arrange.Phrase{StartMs: at, EndMs: math.Min(t.DurationMs, at+ms*(1+0.6*r.Float64()))})
			}
		}
		with.Tracks[p.ID] = t
	}
	return with
}

// playingDoc is a piece whose parts have played for so many bars.
func playingDoc(bars float64, parts ...Part) Document {
	d := piece(parts...)
	for _, p := range parts {
		if p.Bars > 0 {
			d.Paths[0].Blocks = append(d.Paths[0].Blocks, arrange.Block{ID: "b-" + p.ID, Source: p.ID, Bars: bars, Loop: true})
		}
	}
	d.Paths[0].Bars = bars
	return d
}

// taken makes a branch the song.
func taken(d Document, b Branch) Document {
	d.Paths = append(slices.Clone(d.Paths), b.Path)
	d.ActiveID = b.Path.ID
	return d
}

func sound(t *testing.T, d Document, with Planning, what string) []arrange.Block {
	t.Helper()
	blocks := pathBlocks(&d)
	score := ScoreOf(&d)
	score.Blocks = nil
	if got := floor.NewChecker(score, with.Tracks).Check(blocks); len(got) > 0 {
		t.Fatalf("%s broke the floor: %v", what, got)
	}
	return blocks
}

// energy is how much is playing at a bar.
func energy(blocks []arrange.Block, bar float64) float64 {
	sum := 0.0
	for _, b := range blocks {
		if !b.Muted && b.Loop && bar >= b.Bar && bar < b.Bar+b.Bars {
			dial := curveAt(b.Bloom, bar-b.Bar, arrange.DialBloom)
			loud := 0.35 + 0.65*dial/3
			if b.Stage != "" {
				loud = 0.35
			}
			sum += loud * math.Pow(10, math.Min(0, curveAt(b.Gain, bar-b.Bar, 0))/20)
		}
	}
	return sum
}

// look is a stretch written down, to tell two apart.
func look(blocks []arrange.Block, from, to float64) string {
	var rows []any
	for x := from; x < to; x++ {
		var now []string
		for _, b := range blocks {
			if x+0.5 >= b.Bar && x+0.5 < b.Bar+b.Bars {
				v := curveAt(b.Bloom, x+0.5-b.Bar, arrange.DialBloom)
				now = append(now, b.Source+string(b.Stage)+string(rune('A'+int(v*5+0.5))))
			}
		}
		slices.Sort(now)
		rows = append(rows, now)
	}
	out, _ := json.Marshal(rows)
	return string(out)
}

func TestForksDifferInKindAndKeepTheFloor(t *testing.T) {
	d := playingDoc(16, fakePart("drums", arrange.RoleDrums, 4), fakePart("bass", arrange.RoleBass, 4), fakePart("keys", arrange.RoleMusic, 32), fakePart("voice", arrange.RoleLeadVocal, 16))
	d.Parts = append(d.Parts, fakePart("lead", arrange.RoleLead, 4), fakePart("pad", arrange.RoleTexture, 8), fakePart("hit", arrange.RoleOneShot, 0))
	with := heard(d, 1)
	start := time.Now()
	forks := Forks(d, -1, 4, with)
	t.Logf("three forks in %v", time.Since(start))
	if len(forks) != 3 || forks[0].Path.Kind != "stay" || forks[1].Path.Kind != "turn" || forks[2].Path.Kind != "leap" {
		t.Fatalf("forks: %d", len(forks))
	}
	var shape []string
	for _, f := range forks {
		p := f.Path
		if p.AtBar != 16 || p.ParentID != "root" || p.Bars-p.AtBar < 8 || p.Bars-p.AtBar > 16 || p.Reason == "" {
			t.Fatalf("%s: at %v to %v %q", p.Kind, p.AtBar, p.Bars, p.Reason)
		}
		if f.From != 12 || len(f.Context) == 0 {
			t.Fatalf("no context: from %v", f.From)
		}
		for _, b := range f.Context {
			if b.Bar < 12 || b.Bar+b.Bars > 16+1e-9 {
				t.Fatalf("context block %v+%v", b.Bar, b.Bars)
			}
		}
		next := taken(d, f)
		blocks := sound(t, next, with, p.Kind)
		shape = append(shape, look(blocks, 16, p.Bars))
		t.Logf("%s (%g bars): %s", p.Kind, p.Bars-16, p.Reason)
	}
	if shape[0] == shape[1] || shape[1] == shape[2] {
		t.Fatal("two forks are the same")
	}
	again := Forks(d, -1, 4, with)
	other := Forks(d, -1, 5, with)
	same := func(a, b []Branch) bool {
		for i := range a {
			x, y := taken(d, a[i]), taken(d, b[i])
			if look(pathBlocks(&x), 16, a[i].Path.Bars) != look(pathBlocks(&y), 16, b[i].Path.Bars) {
				return false
			}
		}
		return true
	}
	if !same(forks, again) || same(forks, other) {
		t.Fatal("seeds: same must repeat, another must not")
	}
}

func TestThreeEndings(t *testing.T) {
	d := playingDoc(32, band().Parts...)
	with := heard(d, 2)
	start := time.Now()
	ends := ThreeEndings(d, 24, 7, with)
	t.Logf("three endings in %v", time.Since(start))
	if len(ends) != 3 {
		t.Fatalf("%d endings", len(ends))
	}
	var said []string
	for _, e := range ends {
		sound(t, taken(d, e), with, "ending")
		if e.Path.AtBar != 24 || e.Path.Kind != "ending" {
			t.Fatalf("%+v", e.Path)
		}
		said = append(said, e.Path.Reason)
	}
	t.Log(said)
	if said[0] == said[1] && said[1] == said[2] {
		t.Fatal("one template")
	}
	// With a stroke drawn ahead, they reach its end.
	d.Horizon = []arrange.Point{{Bar: 0, Height: 0.6, Density: 0.6}, {Bar: 64, Height: 0.2, Density: 0.2}}
	for _, e := range ThreeEndings(d, 32, 7, with) {
		if e.Path.Bars < 56 || e.Path.Bars > 64 {
			t.Errorf("ends at %v, stroke ends at 64", e.Path.Bars)
		}
	}
}

func TestLockedThingsStay(t *testing.T) {
	d := playingDoc(32, band().Parts...)
	d.Paths[0].Blocks = append(d.Paths[0].Blocks, arrange.Block{ID: "kept", Source: "lead", Bar: 40, Bars: 4, Loop: true})
	d.Paths[0].Locked = []string{"kept", "bass"}
	with := heard(d, 3)
	all := append(Forks(d, 32, 1, with), ThreeEndings(d, 28, 1, with)...)
	l, ok := Linger(d, 8, 1, with)
	if !ok {
		t.Fatal("no linger")
	}
	for _, b := range all {
		next := taken(d, b)
		bass, kept := 0.0, false
		for _, x := range pathBlocks(&next) {
			if x.Source == "bass" {
				bass += x.Bars
				if len(x.Moves) > 0 || len(x.Bloom) > 0 || x.Stage != "" {
					t.Fatalf("locked bass changed: %+v", x)
				}
			}
			if x.ID == "kept" {
				kept = x.Bar == 40 && x.Bars == 4
			}
		}
		if !kept || bass < b.Path.AtBar {
			t.Fatalf("%s lost a lock: kept %v bass %v", b.Path.Kind, kept, bass)
		}
	}
	for _, x := range l.Path.Blocks {
		if x.ID == "kept" && (x.Bars != 4 || x.Bar != 40+l.Added) {
			t.Fatalf("linger changed the locked block: %v+%v", x.Bar, x.Bars)
		}
	}
}

// The test projects' asks (SPEC "Test material"), on generated material.

func TestFourBarLoopBecomesTwoMinutes(t *testing.T) { // green apple
	d := piece(fakePart("loop", arrange.RoleMusic, 4))
	d.TempoBPM, d.Parts[0].Grid.BPM = 136, 136
	with := heard(d, 4)
	const bars = 68.0 // two minutes at 136 BPM
	for seed := range int64(5) {
		b, ok := Life(d, bars, seed, with)
		if !ok {
			t.Fatal("nothing grew")
		}
		blocks := sound(t, taken(d, b), with, "life")
		for _, x := range blocks {
			if len(x.Moves) > 0 || x.Source != "loop" {
				t.Fatalf("more than Bloom: %+v", x)
			}
		}
		seen := map[string]float64{}
		for from := 0.0; from+8 <= bars; from += 4 {
			key := look(blocks, from, from+8)
			if at, ok := seen[key]; ok {
				t.Fatalf("seed %d: bars %v and %v are identical", seed, at, from)
			}
			seen[key] = from
		}
		var lo, hi = 99.0, 0.0
		for x := 0.5; x < bars; x += 4 {
			v := energy(blocks, x)
			if v <= 0 {
				t.Fatalf("seed %d: silent at %v", seed, x)
			}
			lo, hi = math.Min(lo, v), math.Max(hi, v)
		}
		if hi-lo < 0.3 {
			t.Fatalf("seed %d: no arc: %.2f..%.2f", seed, lo, hi)
		}
	}
}

func TestFlatStaysFlatAndStillChanges(t *testing.T) { // evil beat
	d := playingDoc(40, fakePart("drums", arrange.RoleDrums, 4), fakePart("bass", arrange.RoleBass, 4), fakePart("keys", arrange.RoleMusic, 4))
	d.Parts = append(d.Parts, fakePart("lead", arrange.RoleLead, 4), fakePart("drums2", arrange.RoleDrums, 4), fakePart("arp", arrange.RoleLead, 8))
	for _, id := range []string{"lead"} {
		d.Paths[0].Blocks = append(d.Paths[0].Blocks, arrange.Block{ID: "b-" + id, Source: id, Bars: 40, Loop: true})
	}
	with := heard(d, 5)
	before := energy(pathBlocks(&d), 30.5)
	changed := 0
	for seed := range int64(6) {
		for _, f := range Forks(d, 40, seed, with)[:2] { // stay and turn
			next := taken(d, f)
			blocks := sound(t, next, with, f.Path.Kind)
			mean := 0.0
			for x := 40.5; x < f.Path.Bars; x++ {
				mean += energy(blocks, x) / (f.Path.Bars - 40)
			}
			if math.Abs(mean-before)/before > 0.3 {
				t.Errorf("seed %d %s: level went from %.2f to %.2f (%s)", seed, f.Path.Kind, before, mean, f.Path.Reason)
			}
			if look(blocks, 40, 48) != look(blocks, 32, 40) || slices.ContainsFunc(f.Path.Blocks, func(b arrange.Block) bool { return len(b.Moves) > 0 }) {
				changed++
			}
		}
	}
	if changed < 11 {
		t.Errorf("only %d of 12 changed anything", changed)
	}
}

func TestTrailingOffFindsWhatIsNext(t *testing.T) { // stalker
	d := piece(fakePart("beat", arrange.RoleDrums, 4), fakePart("synth", arrange.RoleMusic, 4), fakePart("sub", arrange.RoleBass, 4))
	d.Paths[0].Blocks = []arrange.Block{
		{ID: "a", Source: "beat", Bars: 8, Loop: true}, {ID: "b", Source: "synth", Bars: 8, Loop: true},
		{ID: "c", Source: "synth", Bar: 8, Bars: 12, Loop: true, Gain: []arrange.CurvePoint{{At: 0, V: 0}, {At: 12, V: -50}}},
	}
	d.Paths[0].Bars = 20
	with := heard(d, 6)
	for _, at := range []float64{8, 20} {
		forks := Forks(d, at, 1, with)
		if len(forks) != 3 {
			t.Fatalf("at %v: %d forks", at, len(forks))
		}
		for _, f := range forks {
			blocks := sound(t, taken(d, f), with, f.Path.Kind)
			for x := at + 0.5; x < f.Path.Bars; x += 4 {
				if energy(blocks, x) <= 0 {
					t.Errorf("%s from %v is silent at %v", f.Path.Kind, at, x)
				}
			}
		}
	}
}

func TestEverythingChangesAroundOneThing(t *testing.T) { // synth tyoe beat
	d := playingDoc(32, fakePart("chords", arrange.RoleMusic, 4))
	d.Parts = append(d.Parts, fakePart("drums", arrange.RoleDrums, 4), fakePart("bass", arrange.RoleBass, 4), fakePart("lead", arrange.RoleLead, 4))
	d.Paths[0].Locked = []string{"chords"}
	with := heard(d, 7)
	others := map[string]bool{}
	for _, f := range append(Forks(d, 32, 2, with), ThreeEndings(d, 32, 2, with)...) {
		blocks := sound(t, taken(d, f), with, f.Path.Kind)
		constant := 0.0
		for _, b := range blocks {
			if b.Source != "chords" {
				others[b.Source] = true
				continue
			}
			constant += b.Bars
			if len(b.Bloom)+len(b.Moves) > 0 || b.Stage != "" || b.Speed != 0 {
				t.Fatalf("the constant part changed: %+v", b)
			}
		}
		if constant < f.Path.Bars-1e-9 {
			t.Fatalf("%s: the constant part has gaps (%v of %v)", f.Path.Kind, constant, f.Path.Bars)
		}
	}
	if len(others) < 2 {
		t.Fatalf("nothing came to it: %v", others)
	}
}

func TestLinger(t *testing.T) {
	d := playingDoc(32, band().Parts[:2]...)
	d.Paths[0].Blocks = append(d.Paths[0].Blocks, arrange.Block{ID: "k", Source: "chords", Bar: 16, Bars: 16, Loop: true})
	d.Parts = append(d.Parts, band().Parts[2])
	d.Pin = &Pin{Bar: 24, Bars: 8, Parts: []string{"chords"}}
	d.Horizon = stroke(32, 0.5, 0.8)
	with := heard(d, 8)
	l, ok := Linger(d, 4, 1, with) // the idea is bars 0..16
	if !ok || l.At != 16 || l.Added != 16 || l.Pin.Bar != 40 || l.Path.Bars != 48 {
		t.Fatalf("%v %+v pin %+v bars %v", ok, l.At, l.Pin, l.Path.Bars)
	}
	if l.Horizon[len(l.Horizon)-1].Bar != 48 {
		t.Fatalf("stroke ends at %v", l.Horizon[len(l.Horizon)-1].Bar)
	}
	next := taken(d, Branch{Path: l.Path})
	blocks := sound(t, next, with, "linger")
	if look(blocks, 16, 24) == look(blocks, 8, 16) {
		t.Fatal("held, but Bloom didn't move")
	}
	if look(blocks, 32, 48) != look(pathBlocks(&d), 16, 32) {
		t.Fatal("what follows changed")
	}
	// Smooth at both joins.
	for _, b := range blocks {
		if b.Source == "drums" {
			for _, x := range []float64{16, 32} {
				if a, z := curveAt(b.Bloom, x-0.01, 3), curveAt(b.Bloom, x+0.01, 3); math.Abs(a-z) > 0.1 {
					t.Errorf("a jump at %v: %v to %v", x, a, z)
				}
			}
		}
	}
}

func TestOfferLingerOnce(t *testing.T) {
	d := piece(band().Parts...)
	// Something new every four bars for 48 bars.
	for i := range 12 {
		p := d.Parts[i%4].ID
		d.Paths[0].Blocks = append(d.Paths[0].Blocks, arrange.Block{ID: "x" + string(rune('a'+i)), Source: p, Bar: float64(i * 4), Bars: 4, Loop: true})
	}
	if !ShouldOffer(d, nil) {
		t.Fatal("it never stays")
	}
	// A ghost that turns just as often makes that fine.
	busy := GhostRef{Bars: 48, Turns: []arrange.Turn{{Bar: 4}, {Bar: 8}, {Bar: 12}, {Bar: 16}, {Bar: 20}, {Bar: 24}, {Bar: 28}, {Bar: 32}, {Bar: 36}, {Bar: 40}, {Bar: 44}}, Betrayed: -1}
	if ShouldOffer(d, []GhostRef{busy}) {
		t.Fatal("as busy as its ghost")
	}
	d.Lingered = true
	if ShouldOffer(d, nil) {
		t.Fatal("offered twice")
	}
	if ShouldOffer(playingDoc(64, band().Parts...), nil) {
		t.Fatal("long flat ground is fine")
	}
}

// A few versions of generated sounds go all the way to audio.
func TestForksRender(t *testing.T) {
	dir := t.TempDir()
	kit := fixture.Kit(120, 1)
	d := piece()
	d.TempoBPM = 120
	for name, role := range map[string]arrange.Role{"drums": arrange.RoleDrums, "bass": arrange.RoleBass, "chords": arrange.RoleMusic, "lead": arrange.RoleLead, "pad": arrange.RoleTexture} {
		p := fakePart(name, role, 4)
		p.Grid.BPM, p.Path = 120, filepath.Join(dir, name+".wav")
		if err := kit[name].Write(p.Path); err != nil {
			t.Fatal(err)
		}
		d.Parts = append(d.Parts, p)
	}
	slices.SortFunc(d.Parts, func(a, b Part) int { return int(a.ID[0]) - int(b.ID[0]) })
	for _, id := range []string{"drums", "chords"} {
		d.Paths[0].Blocks = append(d.Paths[0].Blocks, arrange.Block{ID: "b" + id, Source: id, Bars: 8, Loop: true})
	}
	host := &mixfake.Host{}
	for _, f := range Forks(d, 8, 3, Planning{}) {
		next := taken(d, f)
		res, err := render.Build(render.Input{Score: ScoreOf(&next), Mix: true})
		if err != nil {
			t.Fatal(err)
		}
		job := &core.JobContext{TempDir: t.TempDir()}
		out, err := host.RenderSound(context.Background(), job, res.Plan)
		if err != nil {
			t.Fatal(err)
		}
		a, err := floor.ReadAudio(out.Mix)
		if err != nil {
			t.Fatal(err)
		}
		if gaps := floor.Silences(a, 2.5); len(gaps) > 0 {
			t.Errorf("%s: silent stretches %v", f.Path.Kind, gaps)
		}
		t.Logf("%s: %.1f s, %.1f LUFS, %s", f.Path.Kind, out.Seconds, floor.LUFS(a), f.Path.Reason)
	}
}

// Splitting in the middle of a sung line moves the split to where it is whole.
func TestEndingsFromMidSongKeepWordsWhole(t *testing.T) {
	d := playingDoc(32, fakePart("drums", arrange.RoleDrums, 4), fakePart("voice", arrange.RoleLeadVocal, 32))
	with := heard(d, 9)
	for _, at := range []float64{5, 11, 17, 23} {
		for _, e := range ThreeEndings(d, at, 1, with) {
			sound(t, taken(d, e), with, "ending")
		}
	}
}
