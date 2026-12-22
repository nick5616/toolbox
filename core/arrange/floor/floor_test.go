package floor

import (
	"math"
	"math/rand/v2"
	"strings"
	"testing"

	"toolbox/core/arrange"
)

// piece is 100 BPM material at a 100 BPM tempo: song A (vocals, drums, bass,
// music) and song B's bass, drums and music.
func piece() (arrange.Score, map[string]*arrange.Track) {
	src := func(id, group string, role arrange.Role) arrange.Source {
		return arrange.Source{ID: id, Group: group, Name: id, Role: role, Bars: 8, Key: "C major", Grid: arrange.Grid{BPM: 100, Steady: true, Confirmed: true}}
	}
	s := arrange.Score{TempoBPM: 100, Bars: 32, Sources: []arrange.Source{
		src("voice", "A", arrange.RoleLeadVocal), src("drumsA", "A", arrange.RoleDrums), src("bassA", "A", arrange.RoleBass), src("musicA", "A", arrange.RoleMusic),
		src("bassB", "B", arrange.RoleBass), src("drumsB", "B", arrange.RoleDrums), src("musicB", "B", arrange.RoleMusic),
	}}
	bar := 2400.0
	// A line per bar, sung on the first three beats, breathing on the fourth.
	voice := &arrange.Track{}
	for i := range 8 {
		at := float64(i) * bar
		voice.Phrases = append(voice.Phrases, arrange.Phrase{StartMs: at + 50, EndMs: at + 1750, Bar: float64(i)})
		for b := range 3 {
			voice.Notes = append(voice.Notes, arrange.Note{AtMs: at + float64(b)*600 + 50, Ms: 500, Pitch: 64}) // E
		}
	}
	chroma := func(pcs ...int) *arrange.Track {
		t := &arrange.Track{}
		for range 32 {
			row := make([]float32, 12)
			for _, pc := range pcs {
				row[pc] = 1
			}
			t.Chroma = append(t.Chroma, row)
		}
		return t
	}
	return s, map[string]*arrange.Track{"voice": voice, "musicA": chroma(0, 4, 7), "musicB": chroma(0, 5, 8)} // B: F minor, a semitone above E
}

func bl(id, source string, bar, bars float64) arrange.Block {
	return arrange.Block{ID: id, Source: source, Bar: bar, Bars: bars, Loop: true}
}

func promises(c *Checker, blocks ...arrange.Block) string {
	var out []string
	for _, b := range c.Check(blocks) {
		out = append(out, string(b.Promise))
	}
	legal := c.LegalAll(blocks)
	if legal != (len(out) == 0) {
		return "the predicate disagrees: " + strings.Join(out, " ")
	}
	return strings.Join(out, " ")
}

func TestWordsStayWhole(t *testing.T) {
	s, tr := piece()
	c := NewChecker(s, tr)
	for _, tc := range []struct {
		name string
		b    arrange.Block
		want string
	}{
		{"whole bars", bl("v", "voice", 0, 16), ""},
		{"ends in the breath", bl("v", "voice", 0, 2.85), ""},
		{"ends mid-line", bl("v", "voice", 0, 2.4), "words"},
		{"starts mid-line", arrange.Block{ID: "v", Source: "voice", Bars: 2, Offset: 0.3, Loop: true}, "words words"},
		{"a drop-out mid-line", arrange.Block{ID: "v", Source: "voice", Bars: 4, Loop: true, Moves: []arrange.Move{{Kind: arrange.MoveDropOut, At: 1.25, Bars: 0.6}}}, "words"},
		{"a chop is deliberate", arrange.Block{ID: "v", Source: "voice", Bars: 4, Loop: true, Moves: []arrange.Move{{Kind: arrange.MoveChop, At: 1.25, Bars: 1}}}, ""},
		{"on purpose", arrange.Block{ID: "v", Source: "voice", Bars: 2.4, Loop: true, OnPurpose: []arrange.Promise{arrange.PromiseWords}}, ""},
	} {
		if got := promises(c, tc.b); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestOneBassOneKick(t *testing.T) {
	s, tr := piece()
	c := NewChecker(s, tr)
	if got := promises(c, bl("a", "bassA", 0, 8), bl("b", "bassB", 4, 8)); got != "low-end" {
		t.Errorf("two basses: %q", got)
	}
	if got := promises(c, bl("a", "drumsA", 0, 8), bl("b", "drumsB", 0, 8)); got != "low-end" {
		t.Errorf("two kits: %q", got)
	}
	if got := promises(c, bl("a", "bassA", 0, 4), bl("b", "bassB", 4, 4), bl("c", "drumsA", 0, 8)); got != "" {
		t.Errorf("taking turns: %q", got)
	}
}

func TestClashAgainstTheSongItself(t *testing.T) {
	s, tr := piece()
	c := NewChecker(s, tr)
	if got := promises(c, bl("v", "voice", 0, 8), bl("m", "musicA", 0, 8)); got != "" {
		t.Errorf("its own song: %q", got)
	}
	br := c.Check([]arrange.Block{bl("v", "voice", 0, 8), bl("m", "musicB", 0, 8)})
	if len(br) != 1 || br[0].Promise != arrange.PromiseClash || !strings.Contains(br[0].Message, "Try only the drums") {
		t.Fatalf("%+v", br)
	}
	// A shift of a semitone moves the F off the E.
	up := bl("m", "musicB", 0, 8)
	up.Shift = 2
	if got := promises(c, bl("v", "voice", 0, 8), up); got != "" {
		t.Errorf("shifted to fit: %q", got)
	}
	s.Sources[0].Friends = []string{"musicB"}
	if got := promises(NewChecker(s, tr), bl("v", "voice", 0, 8), bl("m", "musicB", 0, 8)); got != "" {
		t.Errorf("friends: %q", got)
	}
}

func TestStretchAndShiftLimits(t *testing.T) {
	s, tr := piece()
	s.TempoBPM = 125
	c := NewChecker(s, tr)
	br := c.Check([]arrange.Block{bl("v", "voice", 0, 8)})
	if len(br) != 1 || br[0].Promise != arrange.PromiseStretch || !strings.Contains(br[0].Message, "25%") {
		t.Fatalf("%+v", br)
	}
	b := bl("m", "musicB", 0, 8)
	b.Shift = 6
	s.TempoBPM = 100
	br = NewChecker(s, tr).Check([]arrange.Block{b})
	if len(br) != 1 || br[0].Message != "“musicB” needs a 6-semitone shift. Try only the drums." {
		t.Fatalf("%+v", br)
	}
	// Drums are never shifted, and half time is free.
	d := bl("d", "drumsB", 0, 8)
	d.Shift = 6
	s.TempoBPM = 200
	if got := promises(NewChecker(s, tr), d); got != "" {
		t.Errorf("half time drums: %q", got)
	}
	s.TempoBPM, s.Finish = 130, "hyperpop"
	if got := promises(NewChecker(s, tr), bl("v", "voice", 0, 8)); got != "" {
		t.Errorf("hyperpop: %q", got)
	}
}

func TestUnsureGridsAreNotLayered(t *testing.T) {
	s, tr := piece()
	s.Sources[4].Grid = arrange.Grid{BPM: 100, Problem: "drifts"}
	c := NewChecker(s, tr)
	if got := promises(c, bl("a", "drumsA", 0, 8), bl("b", "bassB", 0, 8)); got != "time" {
		t.Errorf("%q", got)
	}
	if got := promises(c, bl("b", "bassB", 0, 8)); got != "" {
		t.Errorf("alone: %q", got)
	}
}

// Nothing here may judge a piece's shape: silence, one sound forever, no drop.
func TestShapeIsNotJudged(t *testing.T) {
	s, tr := piece()
	c := NewChecker(s, tr)
	if got := promises(c, bl("m", "musicA", 0, 2), bl("m2", "musicA", 30, 200)); got != "" {
		t.Errorf("%q", got)
	}
}

func versions(n int) []arrange.Block {
	rng := rand.New(rand.NewPCG(1, 2))
	ids := []string{"voice", "drumsA", "bassA", "musicA", "bassB", "drumsB", "musicB"}
	out := make([]arrange.Block, n)
	for i := range out {
		out[i] = bl("b", ids[rng.IntN(len(ids))], float64(rng.IntN(28)), float64(1+rng.IntN(8)))
		out[i].Shift = float64(rng.IntN(7) - 3)
	}
	return out
}

func TestPredicateAllocatesNothing(t *testing.T) {
	s, tr := piece()
	c := NewChecker(s, tr)
	blocks := versions(24)
	n := testing.AllocsPerRun(100, func() {
		for i := range blocks {
			c.Legal(blocks, i)
		}
	})
	if n != 0 {
		t.Fatalf("%v allocations", n)
	}
}

// Grown move by move, a version that only ever accepts legal moves stays legal.
func TestLegalMovesKeepTheFloor(t *testing.T) {
	s, tr := piece()
	c := NewChecker(s, tr)
	pool := versions(4000)
	for start := 0; start+100 <= len(pool); start += 100 {
		var v []arrange.Block
		for _, b := range pool[start : start+100] {
			v = append(v, b)
			if !c.Legal(v, len(v)-1) {
				v = v[:len(v)-1]
			}
		}
		if br := c.Check(v); len(br) != 0 {
			t.Fatalf("%+v", br[0])
		}
	}
}

func BenchmarkLegal(b *testing.B) {
	s, tr := piece()
	c := NewChecker(s, tr)
	blocks := versions(24)
	b.ReportAllocs()
	for i := 0; b.Loop(); i++ {
		c.Legal(blocks, i%len(blocks))
	}
}

// ---------- measured ----------

func clicksAt(rate int, seconds float64, at ...float64) Audio {
	n := int(seconds * float64(rate))
	a := Audio{Rate: rate, L: make([]float64, n), R: make([]float64, n)}
	for _, t := range at {
		for i := range rate / 100 {
			k := int(t*float64(rate)) + i
			if k < n {
				v := 0.6 * math.Sin(float64(i)*0.9) * math.Exp(-float64(i)/80)
				a.L[k], a.R[k] = a.L[k]+v, a.R[k]+v
			}
		}
	}
	return a
}

func tone(seconds, hz, amp float64) Audio {
	n := int(seconds * 44100)
	a := Audio{Rate: 44100, L: make([]float64, n), R: make([]float64, n)}
	for i := range n {
		v := amp * math.Sin(2*math.Pi*hz*float64(i)/44100)
		a.L[i], a.R[i] = v, v
	}
	return a
}

func TestLoudnessAndTruePeak(t *testing.T) {
	// A full-scale 997 Hz stereo sine reads 0 LUFS (BS.1770).
	if got := LUFS(tone(3, 997, 1)); math.Abs(got) > 0.15 {
		t.Errorf("LUFS %v", got)
	}
	// A quarter-rate sine sampled between its peaks: samples say -3, the wave 0.
	a := tone(0.5, 1, 0)
	for i := range a.L {
		a.L[i] = math.Sin(math.Pi/2*float64(i) + math.Pi/4)
	}
	if got := TruePeakDB(a); math.Abs(got) > 0.3 {
		t.Errorf("true peak %v", got)
	}
}

func TestAlignment(t *testing.T) {
	var hits, late []float64
	for i := range 16 {
		hits = append(hits, 0.5+float64(i)*0.5)
		late = append(late, 0.5+float64(i)*0.5+0.024)
	}
	a := clicksAt(44100, 9, hits...)
	if med, p95, n := Alignment([]Audio{a, clicksAt(44100, 9, hits...)}, 120); n < 1 || med > 1.5 || p95 > 2 {
		t.Fatalf("together: %v %v %d", med, p95, n)
	}
	if med, _, n := Alignment([]Audio{a, clicksAt(44100, 9, late...)}, 120); n < 1 || math.Abs(med-24) > 3 {
		t.Fatalf("24 ms late: %v %d", med, n)
	}
}

func TestClicksSilenceAndTheReport(t *testing.T) {
	a := tone(20, 220, 0.3)
	for i := 3*44100 + 37; i < len(a.L); i++ { // a hard jump
		if i < 3*44100+60 {
			a.L[i], a.R[i] = -0.3, -0.3
		}
	}
	for i := 8 * 44100; i < 16*44100; i++ {
		a.L[i], a.R[i] = 0, 0
	}
	plan := arrange.SoundPlan{TempoBPM: 120, Lanes: []arrange.SoundLane{{Clips: []arrange.SoundClip{{AtSec: 0, Sec: 3}, {AtSec: 3, Sec: 17}}}}}
	rep := Measure(Render{Mix: a, Plan: plan, Target: -9})
	var got []string
	for _, b := range rep.Breaks {
		got = append(got, string(b.Promise)+" "+b.Message)
	}
	if len(rep.Clicks) != 1 || len(rep.Silences) != 1 || len(rep.Breaks) != 3 {
		t.Fatalf("%+v %v", rep, got)
	}
	// A gap the score left empty is not an accident.
	plan.Lanes[0].Clips = []arrange.SoundClip{{AtSec: 0, Sec: 8}, {AtSec: 16, Sec: 4}}
	if rep = Measure(Render{Mix: a, Plan: plan}); len(rep.Silences) != 0 {
		t.Fatalf("%+v", rep.Silences)
	}
	if rep = Measure(Render{Mix: a, Plan: plan, Off: []arrange.Promise{arrange.PromiseAll}}); len(rep.Breaks) != 0 {
		t.Fatalf("on purpose: %+v", rep.Breaks)
	}
}
