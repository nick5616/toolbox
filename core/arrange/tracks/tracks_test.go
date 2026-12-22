package tracks

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"toolbox/core/arrange"
)

func TestBarsAndMilliseconds(t *testing.T) {
	steady := arrange.Grid{BPM: 120, FirstMs: 250, Steady: true}
	warped := arrange.Grid{BPM: 120, FirstMs: 100, BarsMs: []float64{100, 2100, 4200, 6150}}
	for _, c := range []struct {
		g       arrange.Grid
		bar, ms float64
	}{
		{steady, 0, 250}, {steady, 2.5, 5250}, {steady, -0.25, -250},
		{warped, 0, 100}, {warped, 0.5, 1100}, {warped, 1.5, 3150}, {warped, 3, 6150},
		{warped, 4, 8100}, {warped, -1, -1900},
	} {
		if got := BarMs(c.g, c.bar); got != c.ms {
			t.Errorf("BarMs(%v) = %v, want %v", c.bar, got, c.ms)
		}
		if got := MsBar(c.g, c.ms); got != c.bar {
			t.Errorf("MsBar(%v) = %v, want %v", c.ms, got, c.bar)
		}
	}
	loop := &arrange.Track{DurationMs: 8000, Grid: arrange.Grid{BPM: 120, Steady: true}}
	if Length(loop) != 4 || Length(&arrange.Track{DurationMs: 400}) != 0 {
		t.Error("length")
	}
}

func TestChordsAndTransposing(t *testing.T) {
	for _, c := range []struct {
		in   string
		by   float64
		want string
	}{{"Dm", 2, "Em"}, {"B", 1, "C"}, {"C", -1, "B"}, {"Bb", 2, "C"}, {"D minor", -3, "B minor"}, {"", 4, ""}, {"N", 1, "N"}} {
		if got := Transpose(c.in, c.by); got != c.want {
			t.Errorf("Transpose(%q, %v) = %q, want %q", c.in, c.by, got, c.want)
		}
	}
	if got := ChordNotes("Dm"); !reflect.DeepEqual(got, []int{50, 57, 62, 65}) {
		t.Errorf("Dm = %v", got)
	}
	if got := ChordNotes("F#"); !reflect.DeepEqual(got, []int{54, 61, 66, 70}) {
		t.Errorf("F# = %v", got)
	}
	if ChordNotes("") != nil {
		t.Error("no chord, no notes")
	}
	tr := &arrange.Track{Chords: []string{"C", "C", "G", "G", "", "F", "F", "F"}}
	if ChordAtBar(tr, 0) != "C" || ChordAtBar(tr, 1) != "F" || ChordAtBar(tr, 9) != "" || ChordAt(tr, 0, 2) != "G" {
		t.Error("chord at bar")
	}
}

func TestHarmonyFollowsBlocks(t *testing.T) {
	keys := &arrange.Track{DurationMs: 4000, Grid: arrange.Grid{BPM: 120, Steady: true},
		Chords: []string{"Dm", "Dm", "Dm", "Dm", "C", "C", "C", "C"}}
	sc := arrange.Score{
		TempoBPM: 120, Bars: 6,
		Sources: []arrange.Source{{ID: "k", Role: arrange.RoleMusic, Shift: 2}, {ID: "d", Role: arrange.RoleDrums}},
		Blocks: []arrange.Block{
			{Source: "d", Bar: 0, Bars: 6},
			{Source: "k", Bar: 0, Bars: 4, Loop: true},
			{Source: "k", Bar: 4, Bars: 1, Offset: 1, Shift: -2},
		},
	}
	got := Harmony(sc, func(arrange.Source) *arrange.Track { return keys })
	want := []struct {
		sec   float64
		chord string
	}{{0, "Em"}, {2, "D"}, {4, "Em"}, {6, "D"}, {8, "C"}}
	if len(got) != len(want) {
		t.Fatalf("got %d chords: %v", len(got), got)
	}
	for i, w := range want {
		if got[i].Sec != w.sec || !reflect.DeepEqual(got[i].Notes, ChordNotes(w.chord)) {
			t.Errorf("chord %d = %v, want %s at %v", i, got[i], w.chord, w.sec)
		}
	}
}

func TestPhraseGapsAndNotes(t *testing.T) {
	tr := &arrange.Track{
		DurationMs: 10000, Grid: arrange.Grid{BPM: 120, Steady: true},
		Phrases: []arrange.Phrase{{StartMs: 1000, EndMs: 3000}, {StartMs: 3100, EndMs: 5000}},
		Notes:   []arrange.Note{{AtMs: 1000, Ms: 500}, {AtMs: 3100, Ms: 200}},
	}
	want := []Gap{{0, 1000}, {5000, 10000}}
	if got := PhraseGaps(tr, 250); !reflect.DeepEqual(got, want) {
		t.Errorf("gaps = %v", got)
	}
	if !InPhrase(tr, 2000) || InPhrase(tr, 3050) {
		t.Error("in phrase")
	}
	if got := NotesBetween(tr, 1, 2); len(got) != 1 || got[0].AtMs != 3100 {
		t.Errorf("notes = %v", got)
	}
}

func TestGuessRole(t *testing.T) {
	for path, want := range map[string]arrange.Role{
		"/s/drums.wav": arrange.RoleDrums, "/s/Song_(Vocals).flac": arrange.RoleLeadVocal,
		"/s/Bass Nectar (Drums).wav": arrange.RoleDrums, "/s/other.ogg": arrange.RoleMusic,
		"/s/soft pad 2.wav": arrange.RoleTexture, "/s/backing vocals.wav": arrange.RoleBackingVocal,
		"/s/mystery.wav": "", "/s/beautiful.wav": "", "/s/808.wav": arrange.RoleBass,
	} {
		if got := GuessRole(path); got != want {
			t.Errorf("%s = %q, want %q", path, got, want)
		}
	}
}

func TestStoreKeysLoadsAndPrunes(t *testing.T) {
	dir := t.TempDir()
	s := NewStore(filepath.Join(dir, "cache"))
	a, b := filepath.Join(dir, "a.wav"), filepath.Join(dir, "moved.wav")
	data := make([]byte, 500_000)
	data[123] = 7
	for _, p := range []string{a, b} {
		if err := os.WriteFile(p, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	ka, _ := s.Key(a)
	kb, _ := s.Key(b)
	if ka == "" || ka != kb {
		t.Fatalf("a copy has another key: %q %q", ka, kb)
	}
	if tr, err := s.Track(a); tr != nil || err != nil {
		t.Fatalf("unprepared: %v %v", tr, err)
	}
	write := func(key string, v int) {
		raw, _ := json.Marshal(arrange.Track{Version: v, FileKey: key, DurationMs: 1})
		if err := os.MkdirAll(s.KeyDir(key), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(s.TrackPath(key), raw, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write(ka, Version)
	if tr, err := s.Track(b); err != nil || tr == nil || tr.FileKey != ka {
		t.Fatalf("prepared: %v %v", tr, err)
	}
	write("old", Version)
	write("stale-format", Version+1)
	if tr, err := s.ByKey("stale-format"); tr != nil || err != nil {
		t.Errorf("another format reads as not prepared: %v %v", tr, err)
	}
	then := time.Now().Add(-40 * 24 * time.Hour)
	for _, p := range []string{s.TrackPath("old"), s.KeyDir("old")} {
		if err := os.Chtimes(p, then, then); err != nil {
			t.Fatal(err)
		}
	}
	s.Prune(MaxAge, MaxBytes)
	if _, err := os.Stat(s.KeyDir("old")); err == nil {
		t.Error("an old key survived")
	}
	if _, err := os.Stat(s.TrackPath(ka)); err != nil {
		t.Error("a fresh key was pruned")
	}
	s.Prune(MaxAge, 0)
	if _, err := os.Stat(s.TrackPath(ka)); err == nil {
		t.Error("the size cap did nothing")
	}
}
