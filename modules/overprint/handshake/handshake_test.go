package handshake

import (
	"math"
	"math/rand/v2"
	"strings"
	"testing"

	"toolbox/core/arrange"
)

const bars = 32

var names = []string{"C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"}

type made struct {
	bpm   float64
	drums []int // steps of 16 hit every bar
	// chords per bar, repeating
	chords []string
	// notes: pitch per beat from a bar
	tune    []int
	tuneBar int
	// gaps: silent steps as [bar, step, count]
	gaps [][3]int
	// loud: level per beat of bars [from, from+4)
	shape     []float64
	shapeFrom int
	words     []word
	seed      uint64
}

type word struct {
	beat float64 // from the downbeat
	text string
}

func build(id string, m made) Song {
	grid := arrange.Grid{BPM: m.bpm, Steady: true, Confirmed: true}
	beat := 60000 / m.bpm
	dur := bars * 4 * beat
	rng := rand.New(rand.NewPCG(m.seed, 1))
	env := make([]float32, bars*16)
	for i := range env {
		env[i] = 0.6 + 0.02*float32(rng.Float64())
	}
	for k, v := range m.shape {
		for q := range 4 {
			env[m.shapeFrom*16+k*4+q] = float32(v)
		}
	}
	for _, g := range m.gaps {
		for k := range g[2] {
			env[g[0]*16+g[1]+k] = 0
		}
	}
	track := func() *arrange.Track {
		return &arrange.Track{DurationMs: dur, Grid: grid, Body: arrange.Body{Envelope: env}}
	}
	drums, music, voice := track(), track(), track()
	for b := range bars {
		for _, s := range m.drums {
			drums.HitsMs = append(drums.HitsMs, (float64(b)*4+float64(s)/4)*beat)
			drums.HitsAmt = append(drums.HitsAmt, 0.9)
		}
		for k := range 4 {
			c := ""
			if len(m.chords) > 0 {
				c = m.chords[b%len(m.chords)]
			}
			music.Chords = append(music.Chords, c)
			_ = k
		}
	}
	for i, p := range m.tune {
		voice.Notes = append(voice.Notes, arrange.Note{AtMs: float64(m.tuneBar*4+i) * beat, Ms: beat * 0.8, Pitch: float64(p), Amt: 0.8})
	}
	s := Song{ID: id, Name: id, WordsGrid: grid, Parts: []Part{
		{Role: arrange.RoleDrums, Track: drums, Grid: grid},
		{Role: arrange.RoleMusic, Track: music, Grid: grid},
		{Role: arrange.RoleLeadVocal, Track: voice, Grid: grid},
	}}
	for _, w := range m.words {
		s.Words = append(s.Words, arrange.Word{Text: w.text, StartMs: w.beat * beat, EndMs: (w.beat + 0.5) * beat})
	}
	return s
}

// random tunes and drums are the decoys every song carries.
func wander(seed uint64, n int) []int {
	rng := rand.New(rand.NewPCG(seed, 2))
	out := []int{62}
	for range n - 1 {
		out = append(out, out[len(out)-1]+rng.IntN(9)-4)
	}
	return out
}

func first(t *testing.T, f []Found, kind string) Found {
	t.Helper()
	for _, x := range f {
		if x.Kind == kind {
			return x
		}
	}
	t.Fatalf("no %s handshake in %+v", kind, f)
	return Found{}
}

func TestPlantedHandshakesAreFoundAndRankAboveDecoys(t *testing.T) {
	odd := []int{0, 3, 6, 10, 11} // a skipping drummer
	rare := []string{"C", "Eb", "Am", "F#"}
	rareUp := []string{"D", "F", "Bm", "G#"} // two semitones up
	motif := []int{60, 67, 65, 68, 63, 70, 66, 61}
	up := make([]int, len(motif))
	for i, p := range motif {
		up[i] = p + 3
	}
	a := build("a", made{bpm: 100, seed: 1, drums: odd, chords: rare, tune: motif, tuneBar: 6, gaps: [][3]int{{12, 8, 4}},
		shape: []float64{1, 1, 0.1, 0.1, 1, 1, 0.1, 0.1, 1, 1, 0.1, 0.1, 1, 1, 0.1, 0.1}, shapeFrom: 16,
		words: []word{{8, "the"}, {9, "night"}, {41, "lighthouse"}, {60, "why"}, {61, "did"}, {62, "you"}, {63, "leave?"}}})
	b := build("b", made{bpm: 128, seed: 2, drums: odd, chords: rareUp, tune: up, tuneBar: 9, gaps: [][3]int{{20, 8, 4}},
		shape: []float64{0.1, 0.1, 1, 1, 0.1, 0.1, 1, 1, 0.1, 0.1, 1, 1, 0.1, 0.1, 1, 1}, shapeFrom: 24,
		words: []word{{8, "the"}, {11, "night"}, {25, "lighthouse"}, {52, "because"}, {53, "the"}, {54, "light"}, {55, "went"}}})

	got := Find([]Song{a, b})
	w := first(t, got, SameWord)
	if !strings.Contains(w.Why, "lighthouse") || w.ABar != 10 || w.BBar != 6 || !strings.Contains(w.Why, "beat 2") {
		t.Errorf("word: %+v", w)
	}
	for _, x := range got {
		if x.Kind == SameWord && strings.Contains(x.Why, "“the”") {
			t.Errorf("a stop word made a handshake: %+v", x)
		}
		if x.Kind == SameWord && strings.Contains(x.Why, "night") && x.Rarity >= w.Rarity {
			t.Errorf("off the beat outranks on the beat: %+v vs %+v", x, w)
		}
	}
	tu := first(t, got, SameTune)
	if tu.ABar != 6 || tu.BBar != 9 || tu.Shift != -3 {
		t.Errorf("tune: %+v", tu)
	}
	wk := first(t, got, SameWalk)
	if wk.Shift != -2 || wk.Rarity < 0.6 {
		t.Errorf("walk: %+v", wk)
	}
	ft := first(t, got, SameFeet)
	if ft.Rarity < 0.55 {
		t.Errorf("odd feet should be rare: %+v", ft)
	}
	lk := first(t, got, LockAndKey)
	if math.Abs(lk.ABar-16) > 3 || math.Abs(lk.BBar-24) > 3 {
		t.Errorf("lock and key: %+v", lk)
	}
	br := first(t, got, SameBreath)
	if br.ABar != 11 || br.BBar != 19 {
		t.Errorf("breath: %+v", br)
	}
	an := first(t, got, Answer)
	if an.A != "a" || an.ABar != 15 || an.BBar != 13 {
		t.Errorf("answer: %+v", an)
	}
}

func TestDecoysStayPolite(t *testing.T) {
	four := []int{0, 4, 8, 12}
	common := []string{"C", "G", "Am", "F"}
	a := build("a", made{bpm: 100, seed: 3, drums: four, chords: common, tune: wander(5, 40), tuneBar: 4})
	b := build("b", made{bpm: 120, seed: 4, drums: four, chords: []string{"E", "B", "C#m", "A"}, tune: wander(9, 40), tuneBar: 4})
	got := Find([]Song{a, b})
	for _, f := range got {
		if f.Rarity > 0.45 {
			t.Errorf("a decoy ranks high: %+v", f)
		}
		if f.Kind == SameTune || f.Kind == SameBreath || f.Kind == LockAndKey {
			t.Errorf("found something that isn't there: %+v", f)
		}
	}
	w := first(t, got, SameWalk)
	if w.Rarity > 0.3 || w.Shift != -4 {
		t.Errorf("four common chords are only polite, and fit 4 down: %+v", w)
	}
}

func TestKeyNeverMatters(t *testing.T) {
	walk := []string{"C", "Eb", "Am", "F#"}
	for up := range 12 {
		moved := make([]string, len(walk))
		for i, c := range walk {
			root, rest, _ := parseChord(c)
			moved[i] = names[(root+up)%12] + rest
		}
		f := Find([]Song{build("a", made{bpm: 100, chords: walk, seed: 1}), build("b", made{bpm: 100, chords: moved, seed: 2})})
		w := first(t, f, SameWalk)
		if int(w.Shift+24)%12 != (12-up)%12 {
			t.Errorf("up %d: shift %v", up, w.Shift)
		}
	}
}
