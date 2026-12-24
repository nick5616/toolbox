package overprint

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
)

// heard is a made-up listening of a song: steady, confirmed, quiet chroma on a
// C chord, with sung lines when it is a voice.
func heard(bpm float64, role arrange.Role) *arrange.Track {
	const sec = 180.0
	beat := 60000 / bpm
	beats := int(sec * 1000 / beat)
	bars := beats / 4
	t := &arrange.Track{
		DurationMs: sec * 1000, Key: "C major", KeyConf: 0.9, Loudness: -12,
		Grid: arrange.Grid{BPM: bpm, Steady: true, Confirmed: true},
	}
	for i := range beats {
		c := make([]float32, 12)
		c[0], c[4], c[7] = 1, 0.7, 0.8
		t.Chroma = append(t.Chroma, c)
		t.Chords = append(t.Chords, "C")
		t.HitsMs, t.HitsAmt = append(t.HitsMs, float64(i)*beat), append(t.HitsAmt, 0.9)
	}
	for i := range bars {
		e := float32(0.4)
		if (i/8)%2 == 1 {
			e = 0.9
		}
		t.Energy = append(t.Energy, e)
		t.Bands = append(t.Bands, []float32{0.3, 0.3, 0.3, 0.2, 0.1})
	}
	if role == arrange.RoleLeadVocal {
		bar := 4 * beat
		for i := 4; i+4 < bars; i += 4 {
			from, to := float64(i)*bar, float64(i)*bar+2.5*bar
			t.Phrases = append(t.Phrases, arrange.Phrase{StartMs: from, EndMs: to, Bar: float64(i), GapMs: 1.5 * bar})
			for at := from; at < to-beat; at += beat {
				t.Notes = append(t.Notes, arrange.Note{AtMs: at, Ms: beat * 0.8, Pitch: 64, Amt: 0.8})
			}
		}
	}
	return t
}

// sheet is two split songs on disk with their listening.
func sheet(t *testing.T) (Document, Lookup) {
	t.Helper()
	return sheetOf(t, map[string]float64{"Alpha": 118, "Beta": 122})
}

// sheetOf is split songs on disk with their listening.
func sheetOf(t *testing.T, songs map[string]float64) (Document, Lookup) {
	t.Helper()
	dir := t.TempDir()
	cache := map[string]*arrange.Track{}
	var paths []string
	names := make([]string, 0, len(songs))
	for name := range songs {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, song := range names {
		bpm := songs[song]
		for _, part := range []string{"vocals", "drums", "bass", "other"} {
			p := filepath.Join(dir, song+" ("+part+").wav")
			if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
				t.Fatal(err)
			}
			paths = append(paths, p)
			cache[p] = heard(bpm, GuessRole(p))
		}
	}
	doc, _, _ := AddFiles(NewDocument(), paths, func(string) string { return "" })
	look := func(p string) *arrange.Track { return cache[p] }
	doc, unheard := SyncGroups(doc, look)
	if len(unheard) != 0 || len(doc.Groups) != len(songs) {
		t.Fatalf("groups %d, unheard %v", len(doc.Groups), unheard)
	}
	return doc, look
}

func TestStemsGroupByNameAndRole(t *testing.T) {
	doc, _ := sheet(t)
	for _, g := range doc.Groups {
		roles := map[arrange.Role]int{}
		for _, tr := range g.Tracks {
			roles[tr.Role]++
		}
		if roles[arrange.RoleLeadVocal] != 1 || roles[arrange.RoleDrums] != 1 || roles[arrange.RoleBass] != 1 || roles[arrange.RoleMusic] != 1 {
			t.Errorf("%s roles %v", g.Name, roles)
		}
	}
	if doc.Groups[0].Ink == doc.Groups[1].Ink {
		t.Error("two songs share an ink")
	}
}

func TestADoubledPartPlaysAndIsOnlyNamed(t *testing.T) {
	doc, look := sheet(t)
	g := doc.Groups[0]
	stem := g.Tracks[0]
	mix := filepath.Join(filepath.Dir(stem.Path), g.Name+".wav")
	if err := os.WriteFile(mix, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	doc.Groups[0].Tracks = append(g.Tracks, Track{ID: "mix", Path: mix, Role: arrange.RoleFullMix})
	wrapped := func(p string) *arrange.Track {
		if p == mix {
			return heard(g.Grid.BPM, arrange.RoleFullMix)
		}
		return look(p)
	}
	p := Print{ID: "p", BPM: g.Grid.BPM, Blocks: []arrange.Block{
		{ID: "a", Source: stem.ID, Bar: 0, Bars: 8},
		{ID: "b", Source: "mix", Bar: 0, Bars: 8},
	}}
	built := BuildScore(doc, p, wrapped)
	muted := 0
	for _, b := range built.Score.Blocks {
		if b.Muted {
			muted++
		}
	}
	if muted != 0 || len(built.Notes) == 0 {
		t.Errorf("muted %d, notes %v", muted, built.Notes)
	}
}

func TestFirstPrintIsSeededAndLegal(t *testing.T) {
	doc, look := sheet(t)
	for seed := int64(1); seed <= 8; seed++ {
		p, err := FirstPrint(doc, look, seed)
		if err != nil {
			t.Fatal(err)
		}
		built := BuildScore(doc, p, look)
		if br := floor.NewChecker(built.Score, built.Tracks).Check(built.Score.Blocks); len(br) > 0 {
			t.Fatalf("seed %d breaks %v", seed, br)
		}
		for _, g := range doc.Groups {
			for _, tr := range g.Tracks {
				if !slices.ContainsFunc(p.Blocks, func(b arrange.Block) bool { return b.Source == tr.ID }) {
					t.Errorf("seed %d left out the %s of %s (%s)", seed, tr.Role, g.Name, p.Reason)
				}
			}
		}
		if secs := p.Bars * 240 / p.BPM; secs < 150 || secs > 240 {
			t.Errorf("seed %d lasts %.0f seconds", seed, secs)
		}
		again, _ := FirstPrint(doc, look, seed)
		again.ID, again.Blocks = p.ID, normalise(p, again)
		a, _ := json.Marshal(p)
		b, _ := json.Marshal(again)
		if string(a) != string(b) {
			t.Fatalf("seed %d is not repeatable:\n%s\n%s", seed, a, b)
		}
	}
}

// normalise gives the second print's blocks the first's ids (ids carry the
// print's own).
func normalise(a, b Print) []arrange.Block {
	out := append([]arrange.Block{}, b.Blocks...)
	for i := range out {
		if i < len(a.Blocks) {
			out[i].ID = a.Blocks[i].ID
		}
	}
	return out
}

func TestRetuneKeepsBlocksOnTheirMusic(t *testing.T) {
	doc, look := sheet(t)
	p, err := FirstPrint(doc, look, 3)
	if err != nil {
		t.Fatal(err)
	}
	doc.Prints = []Print{p}
	s := &Service{m: &Module{}}
	got, err := s.Retune(doc, p.ID, 61) // half time for songs near 120
	if err != nil {
		t.Fatal(err)
	}
	for i, b := range got.Prints[0].Blocks {
		if want := p.Blocks[i].Offset / 2; b.Offset != want {
			t.Fatalf("block %d offset %v, want %v", i, b.Offset, want)
		}
	}
}

func TestSplittingSwapsTheStemsIn(t *testing.T) {
	dir := t.TempDir()
	mix := filepath.Join(dir, "Gamma.wav")
	stems := []string{filepath.Join(dir, "Gamma (vocals).wav"), filepath.Join(dir, "Gamma (drums).wav")}
	for _, p := range append([]string{mix}, stems...) {
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	doc, _, _ := AddFiles(NewDocument(), []string{mix}, func(string) string { return "" })
	doc.Prints = []Print{{ID: "p", Blocks: []arrange.Block{{ID: "b", Source: doc.Groups[0].Tracks[0].ID, Bars: 8}}}}
	got, err := swapStems(doc, 0, stems)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Groups[0].Tracks) != 2 || len(got.Prints[0].Blocks) != 2 {
		t.Fatalf("tracks %d, blocks %d", len(got.Groups[0].Tracks), len(got.Prints[0].Blocks))
	}
}

func TestTempoLeansToTheVoice(t *testing.T) {
	got := ChooseTempo([]TempoIn{{BPM: 100}, {BPM: 110, Voice: true}})
	if got < 105 || got > 110 {
		t.Errorf("tempo %v should sit nearer the voice's 110", got)
	}
	if got := ChooseTempo([]TempoIn{{BPM: 85}, {BPM: 170, Voice: true}}); got != 85 && got != 170 {
		t.Errorf("half and double time should not stretch: %v", got)
	}
}

func TestAGridSetByHandStays(t *testing.T) {
	doc, look := sheet(t)
	doc.Groups[0].Grid.Confirmed = false
	doc.Groups[0].Grid.BPM, doc.Groups[0].GridFrom = 99, gridByHand
	got, _ := SyncGroups(doc, look)
	if got.Groups[0].Grid.BPM != 99 {
		t.Errorf("listening replaced a hand-set grid: %v", got.Groups[0].Grid.BPM)
	}
}

func TestLooseSoundsPrintToo(t *testing.T) {
	doc, look := sheet(t)
	pad := filepath.Join(t.TempDir(), "pad.wav")
	kick := filepath.Join(t.TempDir(), "kick.wav")
	cache := map[string]*arrange.Track{pad: heard(120, arrange.RoleTexture), kick: heard(120, arrange.RoleDrums)}
	for path := range cache {
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	doc.Sounds = []Sound{{ID: "s1", Path: pad, Kind: "texture", Use: "must"}, {ID: "s2", Path: kick, Kind: "one-shot", Hit: "kick", Use: "must"}}
	wrapped := func(p string) *arrange.Track {
		if tr := cache[p]; tr != nil {
			return tr
		}
		return look(p)
	}
	for seed := int64(1); seed <= 6; seed++ {
		p, err := FirstPrint(doc, wrapped, seed)
		if err != nil {
			t.Fatal(err)
		}
		used := map[string]bool{}
		for _, b := range p.Blocks {
			used[b.Source] = true
		}
		if !used["s1"] || !used["s2"] {
			t.Errorf("seed %d left out a must-use sound: %v (%s)", seed, used, p.Reason)
		}
	}
}
